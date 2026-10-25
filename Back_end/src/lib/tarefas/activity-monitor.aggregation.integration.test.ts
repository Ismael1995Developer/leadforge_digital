/**
 * "Sem atividade registrada" — UM aviso por USUÁRIO (FIX.11), Postgres real.
 *
 * Causa corrigida: o monitor avaliava usuário × espaço e cada par gerava a sua
 * notificação (chave `tipo:user:space:idleSince`). Um admin com acesso a
 * quatro espaços recebia quatro avisos iguais.
 *
 * A varredura roda num DOMINGO (como o teste 12 de
 * `activity-monitor.integration.test.ts`): qualquer jornada real ou o default
 * seg–sex cai em "dia não útil" e não grava nada; só os usuários deste teste,
 * configurados para trabalhar aos domingos, entram na avaliação.
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// Implementação REAL; o wrapper só conta as chamadas de carga em lote.
vi.mock("@backend/lib/notificacoes/preferences", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@backend/lib/notificacoes/preferences")
    >();
  return {
    ...actual,
    loadNotificationPreferences: vi.fn(actual.loadNotificationPreferences),
  };
});

import { prisma } from "@backend/lib/prisma";
import { loadNotificationPreferences } from "@backend/lib/notificacoes/preferences";
import { SPACE_IDS, getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  ACTIVITY_MISSING_SILENCE_MS,
  buildActivityMissingWindowKey,
  detectSpaceIdle,
  emitActivityMissing,
  runActivityMonitorSweep,
} from "./activity-monitor";

const TENANT_ID = "leadforge";
const TYPE = "task.activity_missing";
const users: string[] = [];

/** 2026-03-01 é domingo; 10:00 em São Paulo = 13:00 UTC. */
const sunday = (hh: number, mm: number) =>
  new Date(Date.UTC(2026, 2, 1, hh + 3, mm, 0));
const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);
const MIN = 60_000;

async function admin(opts: { wantsAlert?: boolean; spaces?: SpaceId[] } = {}) {
  requireTestDatabaseUrl();
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@agg.test`,
      password: "x",
      name: "Admin Fixture",
      role: "admin",
    },
  });
  users.push(u.id);
  for (const space of opts.spaces ?? SPACE_IDS) {
    await prisma.workSchedule.create({
      data: {
        userId: u.id,
        space,
        timezone: "America/Sao_Paulo",
        workDays: [0],
        workStart: "08:00",
        workEnd: "18:00",
        breaks: [],
        autoPause: false,
        autoCloseAtEnd: true,
      },
    });
  }
  if (opts.wantsAlert ?? true) {
    await prisma.userNotificationPreference.create({
      data: {
        tenantId: TENANT_ID,
        userId: u.id,
        type: TYPE,
        enabled: true,
      },
    });
  }
  return u.id;
}

const avisos = (userId: string) =>
  prisma.notification.findMany({
    where: { userId, type: TYPE },
    orderBy: { createdAt: "asc" },
  });

const alerts = (userId: string) =>
  prisma.userActivityAlert.findMany({ where: { userId } });

/** Duas varreduras: a 1ª registra a detecção, a 2ª (20 min depois) excede a tolerância de 15. */
async function sweepUntilDue(t0: Date) {
  await runActivityMonitorSweep(t0);
  return runActivityMonitorSweep(plus(t0, 20 * MIN));
}

afterEach(async () => {
  const ids = users.splice(0);
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.userActivityAlert.deleteMany({ where: { userId: { in: ids } } });
  await prisma.workSchedule.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

describe("admin com quatro espaços", () => {
  it("recebe UMA notificação, que agrega os espaços", async () => {
    const id = await admin();
    const t0 = sunday(10, 0);

    await sweepUntilDue(t0);

    const rows = await avisos(id);
    expect(rows).toHaveLength(1);
    const n = rows[0];
    expect(n.title).toBe("Sem atividade registrada");
    expect(n.message).toContain("20 minutos");
    // Todos os espaços aparecem no texto, por nome, sem dado pessoal.
    for (const space of SPACE_IDS) {
      expect(n.message).toContain(getSpace(space).name);
    }
    expect(n.metadata).toMatchObject({
      minutesIdle: 20,
      spaces: [...SPACE_IDS],
    });
    expect(n.dedupKey).toBe(
      buildActivityMissingWindowKey(id, plus(t0, 20 * MIN)),
    );
    // Os quatro episódios ficam marcados como avisados juntos.
    const marcados = (await alerts(id)).filter((a) => a.remindedAt !== null);
    expect(marcados).toHaveLength(SPACE_IDS.length);
  });

  it("espaço único: mantém o texto simples, sem lista", async () => {
    const id = await admin({ spaces: ["marketing"] });
    // Admin enxerga todos os espaços, mas só 'marketing' tem jornada de domingo.
    await sweepUntilDue(sunday(10, 0));
    // Os demais espaços usam a jornada padrão (seg–sex): domingo é folga.
    const [n] = await avisos(id);
    expect(n.message).toBe(
      "Você está em sua jornada e está há 20 minutos sem uma tarefa em andamento.",
    );
    expect(n.metadata).toMatchObject({ spaces: ["marketing"] });
  });
});

describe("idempotência", () => {
  it("o cron rodar duas vezes no mesmo instante não duplica", async () => {
    const id = await admin();
    const t0 = sunday(10, 0);
    await sweepUntilDue(t0);
    await runActivityMonitorSweep(plus(t0, 20 * MIN));
    await runActivityMonitorSweep(plus(t0, 21 * MIN));
    expect(await avisos(id)).toHaveLength(1);
  });

  it("dois workers concorrentes criam uma só notificação", async () => {
    const id = await admin();
    const now = sunday(11, 0);
    const due = SPACE_IDS.map((space) => ({
      space,
      idleSince: plus(now, -30 * MIN),
      minutesIdle: 30,
    }));

    const results = await Promise.all([
      emitActivityMissing(id, due, now, { enabled: true }),
      emitActivityMissing(id, due, now, { enabled: true }),
      emitActivityMissing(id, due, now, { enabled: true }),
    ]);

    expect(results.filter((r) => r === "CREATED")).toHaveLength(1);
    expect(await avisos(id)).toHaveLength(1);
  });

  it("varreduras concorrentes (dois processos) também não duplicam", async () => {
    const id = await admin();
    const t0 = sunday(10, 0);
    await runActivityMonitorSweep(t0);
    await Promise.all([
      runActivityMonitorSweep(plus(t0, 20 * MIN)),
      runActivityMonitorSweep(plus(t0, 20 * MIN)),
    ]);
    expect(await avisos(id)).toHaveLength(1);
  });
});

describe("janela de silêncio de 4 horas", () => {
  /** Zera o estado dos espaços, como pausa/cronômetro/fim de expediente fazem. */
  const limparAlertas = (id: string) =>
    prisma.userActivityAlert.deleteMany({ where: { userId: id } });

  it("limpar o alerta e a ausência recomeçar dentro de 4 h NÃO gera outro aviso", async () => {
    const id = await admin();
    const t0 = sunday(10, 0);
    await sweepUntilDue(t0);
    expect(await avisos(id)).toHaveLength(1);

    await limparAlertas(id); // voltou a trabalhar / entrou em pausa
    const t1 = plus(t0, 60 * MIN);
    await runActivityMonitorSweep(t1); // nova 1ª detecção
    await runActivityMonitorSweep(plus(t1, 20 * MIN)); // excede tolerância de novo

    expect(await avisos(id)).toHaveLength(1);
    // Não marcou como avisado: a condição segue pendente para depois da janela.
    const pendentes = (await alerts(id)).filter((a) => a.remindedAt === null);
    expect(pendentes).toHaveLength(SPACE_IDS.length);
  });

  it("outro espaço entrando em condição dentro da janela também é retido", async () => {
    const id = await admin({ spaces: ["marketing"] });
    const t0 = sunday(10, 0);
    await sweepUntilDue(t0);
    expect(await avisos(id)).toHaveLength(1);

    await prisma.workSchedule.create({
      data: {
        userId: id,
        space: "solar",
        timezone: "America/Sao_Paulo",
        workDays: [0],
        workStart: "08:00",
        workEnd: "18:00",
        breaks: [],
        autoPause: false,
        autoCloseAtEnd: true,
      },
    });
    const t1 = plus(t0, 30 * MIN);
    await runActivityMonitorSweep(t1);
    await runActivityMonitorSweep(plus(t1, 20 * MIN));
    expect(await avisos(id)).toHaveLength(1);
  });

  it("passadas as 4 h, se a condição continua, avisa de novo (uma vez)", async () => {
    const id = await admin();
    const t0 = sunday(8, 30);
    await sweepUntilDue(t0); // aviso em t0 + 20 min
    expect(await avisos(id)).toHaveLength(1);

    // Pausa/cronômetro limpa o alerta; a ausência recomeça 1 h depois e é
    // retida pela janela (o aviso anterior tem menos de 4 h).
    await limparAlertas(id);
    const t1 = plus(t0, 60 * MIN);
    await runActivityMonitorSweep(t1);
    await runActivityMonitorSweep(plus(t1, 20 * MIN));
    expect(await avisos(id)).toHaveLength(1);

    // Passadas 4 h do aviso, a ausência pendente avisa — uma única vez.
    const depois = plus(t0, 20 * MIN + ACTIVITY_MISSING_SILENCE_MS + MIN);
    await runActivityMonitorSweep(depois);
    await runActivityMonitorSweep(plus(depois, MIN));
    expect(await avisos(id)).toHaveLength(2);
  });

  it("o silêncio é por usuário: outro admin não é afetado", async () => {
    const a = await admin();
    const b = await admin();
    const t0 = sunday(10, 0);
    await sweepUntilDue(t0);
    expect(await avisos(a)).toHaveLength(1);
    expect(await avisos(b)).toHaveLength(1);
  });
});

describe("preferência desligada", () => {
  it("default OFF: nada é criado, e o estado não é marcado como avisado", async () => {
    const id = await admin({ wantsAlert: false });
    await sweepUntilDue(sunday(10, 0));

    expect(await avisos(id)).toHaveLength(0);
    expect((await alerts(id)).every((a) => a.remindedAt === null)).toBe(true);
  });

  it("desligada explicitamente: o produtor não cria (nem para esconder depois)", async () => {
    const id = await admin({ wantsAlert: false });
    await prisma.userNotificationPreference.create({
      data: { tenantId: TENANT_ID, userId: id, type: TYPE, enabled: false },
    });
    await sweepUntilDue(sunday(10, 0));
    expect(await avisos(id)).toHaveLength(0);
  });

  it("ligar depois avisa a ausência que continua pendente", async () => {
    const id = await admin({ wantsAlert: false });
    const t0 = sunday(10, 0);
    await sweepUntilDue(t0);
    expect(await avisos(id)).toHaveLength(0);

    await prisma.userNotificationPreference.create({
      data: { tenantId: TENANT_ID, userId: id, type: TYPE, enabled: true },
    });
    await runActivityMonitorSweep(plus(t0, 25 * MIN));
    expect(await avisos(id)).toHaveLength(1);
  });

  it("a varredura lê as preferências em UMA consulta, não uma por usuário", async () => {
    await admin();
    await admin();
    await admin();
    const t0 = sunday(10, 0);
    await runActivityMonitorSweep(t0);

    vi.mocked(loadNotificationPreferences).mockClear();
    await runActivityMonitorSweep(plus(t0, 20 * MIN));
    // Uma carga em lote para os 3 usuários com ausência pendente, nunca uma
    // por usuário (nem por espaço).
    expect(loadNotificationPreferences).toHaveBeenCalledTimes(1);
    const [, ids] = vi.mocked(loadNotificationPreferences).mock.calls[0];
    expect(ids.length).toBeGreaterThanOrEqual(3);
  });
});

describe("detectSpaceIdle não avisa sozinho", () => {
  it("devolve DUE sem criar notificação nem marcar remindedAt", async () => {
    const id = await admin({ spaces: ["marketing"] });
    const t0 = sunday(10, 0);
    await detectSpaceIdle(id, "marketing", 15, t0);
    const state = await detectSpaceIdle(
      id,
      "marketing",
      15,
      plus(t0, 20 * MIN),
    );
    expect(state.status).toBe("DUE");
    expect(await avisos(id)).toHaveLength(0);
    expect((await alerts(id))[0].remindedAt).toBeNull();
  });
});
