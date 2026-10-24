/**
 * Presença, sessões e tempo ativo — acesso ao banco.
 *
 * Escrita: só o heartbeat (uma linha por dispositivo, um upsert por minuto) e
 * a revogação. Leitura: o painel de Configurações → Usuários.
 *
 * Isolamento: TODA consulta filtra `tenantId`, recebido do guard
 * (`requireTenantAdmin`), nunca de parâmetro do navegador. IP é dado pessoal
 * e só sai daqui quando o chamador provar que é dono da conta ou Master.
 */

import { prisma } from "@backend/lib/prisma";
import {
  activeDayKey,
  describeClient,
  MAX_CREDIT_SECONDS,
  HEARTBEAT_SECONDS,
  IDLE_WINDOW_SECONDS,
  ONLINE_WINDOW_SECONDS,
  presenceStatus,
  userStatus,
  type PresenceStatus,
} from "./presence";

export interface HeartbeatInput {
  tenantId: string;
  userId: string;
  deviceId: string;
  space?: string | null;
  userAgent?: string | null;
  ip?: string | null;
  now?: Date;
}

export interface HeartbeatResult {
  /** Segundos creditados NESTA batida (0 quando outra aba já creditou). */
  credited: number;
  /** Próxima batida sugerida, em segundos. */
  nextInSeconds: number;
}

/**
 * Registra uma batida de presença.
 *
 * Duas escritas no mesmo passo: a sessão do dispositivo e o acumulado do dia.
 * O crédito sai de `creditSeconds` (regra pura, testada): é o tempo desde a
 * última batida, com teto — nunca "agora menos o início da sessão".
 */
export async function recordHeartbeat(
  input: HeartbeatInput,
): Promise<HeartbeatResult> {
  const now = input.now ?? new Date();
  const client = describeClient(input.userAgent);
  const space = input.space ?? null;
  const chave = {
    tenantId: input.tenantId,
    userId: input.userId,
    deviceId: input.deviceId,
  };

  // 1) Garante a linha do dispositivo. `skipDuplicates` vira ON CONFLICT DO
  //    NOTHING: duas abas abrindo juntas não estouram o índice único.
  await prisma.userPresenceSession.createMany({
    data: [
      {
        ...chave,
        space,
        client,
        ip: input.ip ?? null,
        startedAt: now,
        lastSeenAt: now,
        activeSeconds: 0,
      },
    ],
    skipDuplicates: true,
  });

  // 2) Reabre o que estava encerrado/revogado, do zero: o tempo parado entre
  //    uma sessão e outra não é uso da plataforma.
  const reaberta = await prisma.userPresenceSession.updateMany({
    where: {
      ...chave,
      OR: [{ endedAt: { not: null } }, { revokedAt: { not: null } }],
    },
    data: {
      startedAt: now,
      lastSeenAt: now,
      endedAt: null,
      revokedAt: null,
      revokedById: null,
    },
  });
  if (reaberta.count > 0) {
    return { credited: 0, nextInSeconds: HEARTBEAT_SECONDS };
  }

  // 3) Crédito e carimbo no MESMO comando.
  //
  //    Passo obrigatoriamente atômico: ler `lastSeenAt`, calcular em JS e só
  //    então gravar deixaria dez abas lendo o mesmo valor e creditando dez
  //    vezes o mesmo minuto (era o bug que o teste de abas pegou). Aqui o
  //    `FOR UPDATE` serializa as batidas do dispositivo e a aritmética roda
  //    sobre a linha já atualizada pela anterior — a segunda aba encontra
  //    zero segundo para creditar.
  const [linha] = await prisma.$queryRaw<{ credited: number }[]>`
    WITH atual AS (
      SELECT "id", "lastSeenAt"
        FROM "UserPresenceSession"
       WHERE "tenantId" = ${input.tenantId}
         AND "userId" = ${input.userId}
         AND "deviceId" = ${input.deviceId}
       FOR UPDATE
    ), calculo AS (
      SELECT "id",
             LEAST(
               GREATEST(FLOOR(EXTRACT(EPOCH FROM (${now}::timestamp - "lastSeenAt"))), 0),
               ${MAX_CREDIT_SECONDS}
             )::int AS credited
        FROM atual
    )
    UPDATE "UserPresenceSession" s
       SET "lastSeenAt" = ${now},
           "space" = ${space},
           "client" = ${client},
           "ip" = ${input.ip ?? null},
           "activeSeconds" = s."activeSeconds" + c.credited
      FROM calculo c
     WHERE s."id" = c."id"
    RETURNING c.credited
  `;
  const credited = linha?.credited ?? 0;

  if (credited > 0) {
    const day = activeDayKey(now);
    await prisma.userActiveDaily.upsert({
      where: {
        tenantId_userId_day_space: {
          tenantId: input.tenantId,
          userId: input.userId,
          day,
          space: space ?? "-",
        },
      },
      create: {
        tenantId: input.tenantId,
        userId: input.userId,
        day,
        space: space ?? "-",
        activeSeconds: credited,
      },
      update: { activeSeconds: { increment: credited } },
    });
  }

  return { credited, nextInSeconds: HEARTBEAT_SECONDS };
}

/** Encerra a sessão do dispositivo (logout explícito). */
export async function endSession(input: {
  tenantId: string;
  userId: string;
  deviceId: string;
  now?: Date;
}): Promise<void> {
  await prisma.userPresenceSession.updateMany({
    where: {
      tenantId: input.tenantId,
      userId: input.userId,
      deviceId: input.deviceId,
      endedAt: null,
    },
    data: { endedAt: input.now ?? new Date() },
  });
}

export interface SessionRowDTO {
  id: string;
  userId: string;
  deviceId: string;
  space: string | null;
  client: string | null;
  /** Só preenchido para quem pode ver dado pessoal. */
  ip: string | null;
  startedAt: string;
  lastSeenAt: string;
  activeSeconds: number;
  status: PresenceStatus;
  revokedAt: string | null;
  endedAt: string | null;
  /** É o dispositivo de quem está olhando. */
  current: boolean;
}

/**
 * Sessões de um usuário (ou do tenant inteiro, sem `userId`).
 *
 * `canSeeIp` vem do guard, nunca de query string: sem ele o IP sai `null` em
 * vez de ser filtrado depois na tela — dado pessoal não deve nem trafegar.
 */
export async function listSessions(options: {
  tenantId: string;
  userId?: string;
  canSeeIp: boolean;
  currentDeviceId?: string | null;
  includeClosed?: boolean;
  now?: Date;
}): Promise<SessionRowDTO[]> {
  const now = options.now ?? new Date();
  const rows = await prisma.userPresenceSession.findMany({
    where: {
      tenantId: options.tenantId,
      ...(options.userId ? { userId: options.userId } : {}),
      ...(options.includeClosed
        ? {}
        : {
            endedAt: null,
            revokedAt: null,
            lastSeenAt: {
              gte: new Date(now.getTime() - IDLE_WINDOW_SECONDS * 1000),
            },
          }),
    },
    orderBy: { lastSeenAt: "desc" },
    take: 200,
  });
  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    deviceId: r.deviceId,
    space: r.space,
    client: r.client,
    ip: options.canSeeIp ? r.ip : null,
    startedAt: r.startedAt.toISOString(),
    lastSeenAt: r.lastSeenAt.toISOString(),
    activeSeconds: r.activeSeconds,
    status: presenceStatus(r, now),
    revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
    endedAt: r.endedAt ? r.endedAt.toISOString() : null,
    current: Boolean(
      options.currentDeviceId && r.deviceId === options.currentDeviceId,
    ),
  }));
}

/**
 * Revogação de verdade: marca as sessões observadas E move
 * `User.sessionsValidFrom`, que é o que o callback `jwt` confere para recusar
 * cookies antigos. Sem o segundo passo isto seria só enfeite de tela.
 *
 * Derruba TODAS as sessões do usuário — o JWT não carrega dispositivo, então
 * prometer "encerrar só este aparelho" seria mentira.
 */
export async function revokeUserSessions(input: {
  tenantId: string;
  userId: string;
  actorId: string;
  now?: Date;
}): Promise<{ sessions: number }> {
  const now = input.now ?? new Date();
  const [sessions] = await prisma.$transaction([
    prisma.userPresenceSession.updateMany({
      where: {
        tenantId: input.tenantId,
        userId: input.userId,
        revokedAt: null,
      },
      data: { revokedAt: now, revokedById: input.actorId },
    }),
    prisma.user.update({
      where: { id: input.userId },
      data: { sessionsValidFrom: now },
    }),
  ]);
  return { sessions: sessions.count };
}

export interface UserPresenceDTO {
  userId: string;
  status: PresenceStatus;
  lastSeenAt: string | null;
  devices: number;
}

/** Status online de vários usuários de uma vez (uma query só, sem N+1). */
export async function presenceByUser(options: {
  tenantId: string;
  now?: Date;
}): Promise<Map<string, UserPresenceDTO>> {
  const now = options.now ?? new Date();
  const rows = await prisma.userPresenceSession.findMany({
    where: {
      tenantId: options.tenantId,
      endedAt: null,
      revokedAt: null,
      lastSeenAt: {
        gte: new Date(now.getTime() - IDLE_WINDOW_SECONDS * 1000),
      },
    },
    select: { userId: true, lastSeenAt: true, endedAt: true, revokedAt: true },
  });
  const porUsuario = new Map<string, typeof rows>();
  for (const row of rows) {
    const lista = porUsuario.get(row.userId) ?? [];
    lista.push(row);
    porUsuario.set(row.userId, lista);
  }
  const saida = new Map<string, UserPresenceDTO>();
  for (const [userId, sessoes] of porUsuario) {
    const ultimo = sessoes.reduce(
      (max, s) => (s.lastSeenAt > max ? s.lastSeenAt : max),
      sessoes[0].lastSeenAt,
    );
    saida.set(userId, {
      userId,
      status: userStatus(sessoes, now),
      lastSeenAt: ultimo.toISOString(),
      devices: sessoes.length,
    });
  }
  return saida;
}

export interface ActiveTimeRow {
  day: string;
  userId: string;
  activeSeconds: number;
}

/**
 * Tempo ativo por dia/usuário no período — lido do acumulado diário, então a
 * tela não varre sessão nenhuma.
 *
 * É ESTIMATIVA de uso da plataforma. Não é hora trabalhada: essa continua
 * vindo de `TaskTimeEntry` (Jornada), e os dois nunca se somam.
 */
export async function activeTimeByDay(options: {
  tenantId: string;
  from: string;
  to: string;
  userId?: string;
  space?: string;
}): Promise<ActiveTimeRow[]> {
  const rows = await prisma.userActiveDaily.groupBy({
    by: ["day", "userId"],
    where: {
      tenantId: options.tenantId,
      day: { gte: options.from, lte: options.to },
      ...(options.userId ? { userId: options.userId } : {}),
      ...(options.space ? { space: options.space } : {}),
    },
    _sum: { activeSeconds: true },
    orderBy: [{ day: "asc" }],
  });
  return rows.map((r) => ({
    day: r.day,
    userId: r.userId,
    activeSeconds: r._sum.activeSeconds ?? 0,
  }));
}

/**
 * Encerra sessões que ficaram penduradas (navegador fechado sem logout — não
 * existe evento confiável de "fechei a aba"). Roda na varredura de retenção.
 */
export async function closeStaleSessions(now = new Date()): Promise<number> {
  const limite = new Date(now.getTime() - IDLE_WINDOW_SECONDS * 1000);
  const { count } = await prisma.userPresenceSession.updateMany({
    where: { endedAt: null, revokedAt: null, lastSeenAt: { lt: limite } },
    data: { endedAt: now },
  });
  return count;
}

export { HEARTBEAT_SECONDS, ONLINE_WINDOW_SECONDS };
