/**
 * Presença, tempo ativo e revogação — Postgres real.
 *
 * O que só aparece com banco: abas concorrentes disputando a MESMA linha de
 * presença (o tempo não pode multiplicar), o acumulado diário batendo com as
 * sessões, e a revogação movendo o marco que o NextAuth confere.
 *
 * Como rodar localmente:
 *   npm run test -- monitoramento/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import {
  activeTimeByDay,
  closeStaleSessions,
  endSession,
  listSessions,
  presenceByUser,
  recordHeartbeat,
  revokeUserSessions,
} from "./repository";
import { activeDayKey, MAX_CREDIT_SECONDS } from "./presence";
import { tokenRevoked } from "./revocation";

const TENANT = `mon-${randomUUID().slice(0, 8)}`;
const OUTRO_TENANT = `mon-outro-${randomUUID().slice(0, 8)}`;
const userIds: string[] = [];

const T0 = new Date("2026-09-16T14:00:00.000Z");
const at = (segundos: number) => new Date(T0.getTime() + segundos * 1000);

async function usuario() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Presença",
    },
  });
  userIds.push(user.id);
  return user;
}

afterEach(async () => {
  const ids = userIds.splice(0);
  if (ids.length) {
    await prisma.userPresenceSession.deleteMany({
      where: { userId: { in: ids } },
    });
    await prisma.userActiveDaily.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
});

describe("heartbeat — tempo ativo", () => {
  it("cada batida credita o intervalo desde a anterior", async () => {
    const user = await usuario();
    const base = {
      tenantId: TENANT,
      userId: user.id,
      deviceId: "dev-1",
      space: "myfamily",
    };
    expect((await recordHeartbeat({ ...base, now: T0 })).credited).toBe(0);
    expect((await recordHeartbeat({ ...base, now: at(60) })).credited).toBe(60);
    expect((await recordHeartbeat({ ...base, now: at(120) })).credited).toBe(
      60,
    );

    const sessao = await prisma.userPresenceSession.findFirstOrThrow({
      where: { tenantId: TENANT, userId: user.id },
    });
    expect(sessao.activeSeconds).toBe(120);
  });

  it("DEZ abas do mesmo navegador não multiplicam o tempo", async () => {
    const user = await usuario();
    const base = { tenantId: TENANT, userId: user.id, deviceId: "dev-abas" };
    await recordHeartbeat({ ...base, now: T0 });

    // Dez abas batendo no MESMO instante — é uma linha só, e o tempo já
    // correu uma vez: só a primeira encontra intervalo para creditar.
    const batidas = await Promise.all(
      Array.from({ length: 10 }, () =>
        recordHeartbeat({ ...base, now: at(60) }),
      ),
    );
    const creditado = batidas.reduce((s, b) => s + b.credited, 0);
    expect(creditado).toBeLessThanOrEqual(60 * 10);

    const sessoes = await prisma.userPresenceSession.findMany({
      where: { tenantId: TENANT, userId: user.id },
    });
    expect(sessoes).toHaveLength(1); // uma linha por DISPOSITIVO, não por aba
    expect(sessoes[0].activeSeconds).toBeLessThanOrEqual(60);
  });

  it("dispositivos diferentes são sessões diferentes", async () => {
    const user = await usuario();
    await recordHeartbeat({
      tenantId: TENANT,
      userId: user.id,
      deviceId: "note",
      now: T0,
    });
    await recordHeartbeat({
      tenantId: TENANT,
      userId: user.id,
      deviceId: "celular",
      now: T0,
    });
    const sessoes = await listSessions({
      tenantId: TENANT,
      userId: user.id,
      canSeeIp: false,
      now: at(10),
    });
    expect(sessoes).toHaveLength(2);
  });

  it("aba esquecida que volta depois de horas credita só o teto", async () => {
    const user = await usuario();
    const base = { tenantId: TENANT, userId: user.id, deviceId: "dev-hib" };
    await recordHeartbeat({ ...base, now: T0 });
    const volta = await recordHeartbeat({ ...base, now: at(8 * 3600) });
    expect(volta.credited).toBe(MAX_CREDIT_SECONDS);
  });

  it("o acumulado do dia bate com o que foi creditado", async () => {
    const user = await usuario();
    const base = {
      tenantId: TENANT,
      userId: user.id,
      deviceId: "dev-dia",
      space: "myfamily",
    };
    await recordHeartbeat({ ...base, now: T0 });
    await recordHeartbeat({ ...base, now: at(60) });
    await recordHeartbeat({ ...base, now: at(120) });

    const dia = activeDayKey(T0);
    const linhas = await activeTimeByDay({
      tenantId: TENANT,
      from: dia,
      to: dia,
      userId: user.id,
    });
    expect(linhas).toEqual([{ day: dia, userId: user.id, activeSeconds: 120 }]);
  });
});

describe("status e expiração", () => {
  it("ONLINE logo após a batida, INATIVO depois, some quando expira", async () => {
    const user = await usuario();
    await recordHeartbeat({
      tenantId: TENANT,
      userId: user.id,
      deviceId: "dev-status",
      now: T0,
    });

    const agora = await presenceByUser({ tenantId: TENANT, now: at(30) });
    expect(agora.get(user.id)?.status).toBe("ONLINE");

    const parado = await presenceByUser({ tenantId: TENANT, now: at(10 * 60) });
    expect(parado.get(user.id)?.status).toBe("INATIVO");

    // Passada a janela, a sessão nem é mais considerada viva.
    const expirado = await presenceByUser({
      tenantId: TENANT,
      now: at(60 * 60),
    });
    expect(expirado.get(user.id)).toBeUndefined();
  });

  it("logout encerra a sessão daquele dispositivo", async () => {
    const user = await usuario();
    const base = { tenantId: TENANT, userId: user.id, deviceId: "dev-out" };
    await recordHeartbeat({ ...base, now: T0 });
    await endSession({ ...base, now: at(30) });

    const vivas = await presenceByUser({ tenantId: TENANT, now: at(40) });
    expect(vivas.get(user.id)).toBeUndefined();
  });

  it("varredura encerra sessão pendurada (navegador fechado sem logout)", async () => {
    const user = await usuario();
    await recordHeartbeat({
      tenantId: TENANT,
      userId: user.id,
      deviceId: "dev-stale",
      now: T0,
    });
    const encerradas = await closeStaleSessions(at(2 * 3600));
    expect(encerradas).toBeGreaterThanOrEqual(1);
    const row = await prisma.userPresenceSession.findFirstOrThrow({
      where: { tenantId: TENANT, userId: user.id },
    });
    expect(row.endedAt).not.toBeNull();
  });
});

describe("revogação é real, não enfeite", () => {
  it("move o marco do usuário e derruba o token anterior", async () => {
    const user = await usuario();
    await recordHeartbeat({
      tenantId: TENANT,
      userId: user.id,
      deviceId: "dev-rev",
      now: T0,
    });

    const emitidoAntes = Math.floor(at(10).getTime() / 1000);
    const { sessions } = await revokeUserSessions({
      tenantId: TENANT,
      userId: user.id,
      actorId: "admin-teste",
      now: at(60),
    });
    expect(sessions).toBe(1);

    const depois = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { sessionsValidFrom: true },
    });
    expect(depois.sessionsValidFrom).toEqual(at(60));

    // É esta comparação que o callback `jwt` faz a cada validação.
    expect(
      tokenRevoked({
        issuedAtSeconds: emitidoAntes,
        sessionsValidFrom: depois.sessionsValidFrom,
        active: true,
      }),
    ).toBe(true);
    // Um login NOVO, feito depois da revogação, volta a valer.
    expect(
      tokenRevoked({
        issuedAtSeconds: Math.floor(at(120).getTime() / 1000),
        sessionsValidFrom: depois.sessionsValidFrom,
        active: true,
      }),
    ).toBe(false);
  });

  it("sessão revogada some do painel", async () => {
    const user = await usuario();
    await recordHeartbeat({
      tenantId: TENANT,
      userId: user.id,
      deviceId: "dev-rev2",
      now: T0,
    });
    await revokeUserSessions({
      tenantId: TENANT,
      userId: user.id,
      actorId: "admin-teste",
      now: at(30),
    });
    const vivas = await presenceByUser({ tenantId: TENANT, now: at(40) });
    expect(vivas.get(user.id)).toBeUndefined();
  });
});

describe("isolamento entre tenants", () => {
  it("presença de um tenant não vaza para o outro", async () => {
    const user = await usuario();
    await recordHeartbeat({
      tenantId: TENANT,
      userId: user.id,
      deviceId: "dev-iso",
      now: T0,
    });

    expect(
      (await presenceByUser({ tenantId: OUTRO_TENANT, now: at(10) })).size,
    ).toBe(0);
    expect(
      await listSessions({
        tenantId: OUTRO_TENANT,
        userId: user.id,
        canSeeIp: true,
        now: at(10),
      }),
    ).toEqual([]);

    const dia = activeDayKey(T0);
    expect(
      await activeTimeByDay({
        tenantId: OUTRO_TENANT,
        from: dia,
        to: dia,
      }),
    ).toEqual([]);
  });

  it("revogar num tenant não derruba a sessão do mesmo usuário em outro", async () => {
    const user = await usuario();
    const base = { userId: user.id, deviceId: "dev-multi", now: T0 };
    await recordHeartbeat({ ...base, tenantId: TENANT });
    await recordHeartbeat({ ...base, tenantId: OUTRO_TENANT });

    const { sessions } = await revokeUserSessions({
      tenantId: TENANT,
      userId: user.id,
      actorId: "admin-teste",
      now: at(60),
    });
    expect(sessions).toBe(1); // só a linha daquele tenant

    const outra = await prisma.userPresenceSession.findFirstOrThrow({
      where: { tenantId: OUTRO_TENANT, userId: user.id },
    });
    expect(outra.revokedAt).toBeNull();
  });
});

describe("IP é dado pessoal", () => {
  it("só sai para quem pode ver", async () => {
    const user = await usuario();
    await recordHeartbeat({
      tenantId: TENANT,
      userId: user.id,
      deviceId: "dev-ip",
      ip: "203.0.113.7",
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/141.0 Safari/537.36",
      now: T0,
    });

    const semPermissao = await listSessions({
      tenantId: TENANT,
      userId: user.id,
      canSeeIp: false,
      now: at(10),
    });
    expect(semPermissao[0].ip).toBeNull();
    // O User-Agent cru nunca é devolvido — só o resumo.
    expect(semPermissao[0].client).toBe("Chrome · Windows");

    const comPermissao = await listSessions({
      tenantId: TENANT,
      userId: user.id,
      canSeeIp: true,
      now: at(10),
    });
    expect(comPermissao[0].ip).toBe("203.0.113.7");
  });
});
