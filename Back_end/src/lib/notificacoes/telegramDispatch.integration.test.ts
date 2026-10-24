/**
 * Entrega pelo Telegram da Central de Notificações, contra o Postgres real
 * (banco `_test`). A Bot API é sempre um transporte INJETADO — nenhum teste
 * daqui alcança `api.telegram.org` (ver test/guard-telegram.ts).
 *
 * Como rodar localmente:
 *   npm run test -- notificacoes/telegramDispatch.integration
 */

import { randomInt, randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// telegramDispatch → activity-monitor → usuarios → spaces/server →
// next/headers: mesmo motivo do emailDispatch.integration.test.ts.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", () => ({ sendEmail: vi.fn() }));
vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn(),
  logError: vi.fn(),
  logInfo: vi.fn(),
}));

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { sendEmail } from "@backend/lib/email/sender";
import { logError, logWarn } from "@backend/lib/observability/logger";
import {
  buildActivityMissingDedupKey,
  buildActivityMissingEvent,
  TASK_ACTIVITY_MISSING_EVENT,
  upsertActivityMonitorSettings,
} from "@backend/lib/tarefas/activity-monitor";
import {
  takeTelegramGuardAttempts,
  type TelegramFetch,
} from "@backend/lib/telegram/bot-api";
import { runEmailEscalationSweep } from "./emailDispatch";
import {
  activityMissingTelegramText,
  classifyTelegramSend,
  MAX_TELEGRAM_ATTEMPTS,
  runTelegramDispatchSweep,
  TELEGRAM_RETRY_LEASE_MS,
} from "./telegramDispatch";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const createdUserIds: string[] = [];

async function novoUsuario(
  opts: { chat?: boolean; active?: boolean; kind?: "HUMAN" | "AI" } = {},
) {
  const chatId =
    opts.chat === false ? null : String(randomInt(100_000_000, 2_000_000_000));
  const user = await prisma.user.create({
    data: {
      email: `tg-dispatch-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Fulana Nome Pessoal",
      role: "colaborador",
      spaces: [SPACE],
      active: opts.active ?? true,
      kind: opts.kind ?? "HUMAN",
      // O teste de isolamento também dispara o e-mail da mesma
      // notificação: o usuário precisa da permissão daquele canal.
      emailNotifications: ["activity.missing_task"],
      telegramChatId: chatId,
    },
  });
  createdUserIds.push(user.id);
  return { user, chatId };
}

/** Pessoa parada desde `idleSince`, com a notificação do episódio. */
async function ausencia(
  userId: string,
  opts: { idleSince?: Date; createdAt?: Date } = {},
) {
  const idleSince = opts.idleSince ?? new Date(Date.now() - 40 * 60_000);
  const createdAt = opts.createdAt ?? new Date(Date.now() - 20 * 60_000);
  await prisma.userActivityAlert.upsert({
    where: {
      tenantId_userId_space: { tenantId: TENANT_ID, userId, space: SPACE },
    },
    create: {
      tenantId: TENANT_ID,
      userId,
      space: SPACE,
      idleSince,
      remindedAt: idleSince,
    },
    update: { idleSince, remindedAt: idleSince },
  });
  const event = buildActivityMissingEvent(userId, SPACE, idleSince, createdAt);
  return prisma.notification.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      userId,
      type: TASK_ACTIVITY_MISSING_EVENT,
      title: "Sem atividade registrada",
      message: `Você está em sua jornada e está há ${event.minutesIdle} minutos sem uma tarefa em andamento.`,
      metadata: { minutesIdle: event.minutesIdle, idleSince: event.idleSince },
      dedupKey: buildActivityMissingDedupKey(event),
      createdAt,
    },
  });
}

async function entrega(notificationId: string, channel: "TELEGRAM" | "EMAIL") {
  return prisma.notificationDelivery.findUnique({
    where: { notificationId_channel: { notificationId, channel } },
  });
}

function botApi(body: unknown, status = 200, delayMs = 0): TelegramFetch {
  return vi.fn(async () => {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    return new Response(JSON.stringify(body), { status });
  });
}

const OK = { ok: true, result: { message_id: 1 } };

/** Chamadas à Bot API para um chat específico — ignora as de outros testes. */
function chamadasPara(fetchImpl: TelegramFetch, chatId: string | null) {
  return vi
    .mocked(fetchImpl)
    .mock.calls.map(([, init]) => JSON.parse(init.body as string))
    .filter((b) => b.chat_id === chatId);
}

const depois = (ms: number) => new Date(Date.now() + ms);

beforeEach(() => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456:TOKEN-DE-TESTE");
  vi.mocked(logWarn).mockClear();
  vi.mocked(logError).mockClear();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  const userIds = createdUserIds.splice(0);
  if (userIds.length) {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    }); // cascata limpa NotificationDelivery
    await prisma.userActivityAlert.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});

describe("schema", () => {
  it("o enum NotificationChannel tem TELEGRAM (migration aplicada)", async () => {
    const rows = await prisma.$queryRaw<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::"NotificationChannel"))::text AS v`;
    expect(rows.map((r) => r.v)).toEqual(
      expect.arrayContaining(["EMAIL", "TELEGRAM"]),
    );
  });
});

describe("classifyTelegramSend", () => {
  it("mapeia a resposta da Bot API no destino da entrega", () => {
    expect(classifyTelegramSend({ ok: true, result: {} })).toBe("sent");
    for (const [code, kind] of [
      [403, "undeliverable"],
      [400, "undeliverable"],
      [429, "rate_limited"],
      [401, "bot_unauthorized"],
      [404, "bot_unauthorized"],
      [500, "retry"],
      [502, "retry"],
    ] as const) {
      expect(
        classifyTelegramSend({ ok: false, error: "x", errorCode: code }),
      ).toBe(kind);
    }
    // Rede/tempo esgotado: sem código.
    expect(classifyTelegramSend({ ok: false, error: "rede" })).toBe("retry");
  });

  it("o texto é o da notificação, sem dado pessoal", () => {
    const texto = activityMissingTelegramText(
      {
        title: "Sem atividade registrada",
        message: "Há 20 minutos sem tarefa.",
      },
      "https://exemplo.test/dashboard/meu-dia",
    );
    expect(texto).toContain("Sem atividade registrada");
    expect(texto).toContain("https://exemplo.test/dashboard/meu-dia");
  });
});

describe("runTelegramDispatchSweep — entrega", () => {
  it("chatId válido: envia ao chat do próprio usuário, uma vez, e marca SENT", async () => {
    const { user, chatId } = await novoUsuario();
    const n = await ausencia(user.id);
    const fetchImpl = botApi(OK);

    await runTelegramDispatchSweep({ fetchImpl });

    const enviados = chamadasPara(fetchImpl, chatId);
    expect(enviados).toHaveLength(1);
    expect(enviados[0].text).toContain("Sem atividade registrada");
    expect(enviados[0].text).not.toContain("Fulana");
    const d = await entrega(n.id, "TELEGRAM");
    expect(d).toMatchObject({ status: "SENT", error: null });
    expect(d?.deliveredAt).toBeInstanceOf(Date);
  });

  it("mesma notificação nunca sai duas vezes em varreduras seguidas", async () => {
    const { user, chatId } = await novoUsuario();
    await ausencia(user.id);
    const fetchImpl = botApi(OK);

    await runTelegramDispatchSweep({ fetchImpl });
    await runTelegramDispatchSweep({ fetchImpl });
    await runTelegramDispatchSweep({
      fetchImpl,
      now: depois(TELEGRAM_RETRY_LEASE_MS * 2),
    });

    expect(chamadasPara(fetchImpl, chatId)).toHaveLength(1);
  });

  it("duas varreduras AO MESMO TEMPO: uma envia, a outra não", async () => {
    const { user, chatId } = await novoUsuario();
    const n = await ausencia(user.id);
    const fetchImpl = botApi(OK, 200, 50);

    await Promise.all([
      runTelegramDispatchSweep({ fetchImpl }),
      runTelegramDispatchSweep({ fetchImpl }),
    ]);

    expect(chamadasPara(fetchImpl, chatId)).toHaveLength(1);
    expect((await entrega(n.id, "TELEGRAM"))?.status).toBe("SENT");
  });

  it("ausência já encerrada: não envia nem cria entrega", async () => {
    const { user, chatId } = await novoUsuario();
    const n = await ausencia(user.id);
    await prisma.userActivityAlert.deleteMany({ where: { userId: user.id } });
    const fetchImpl = botApi(OK);

    await runTelegramDispatchSweep({ fetchImpl });

    expect(chamadasPara(fetchImpl, chatId)).toHaveLength(0);
    expect(await entrega(n.id, "TELEGRAM")).toBeNull();
  });
});

describe("runTelegramDispatchSweep — não entregável", () => {
  it("usuário sem chatId: não entregável de saída, sem Bot API e sem erro", async () => {
    const { user } = await novoUsuario({ chat: false });
    const n = await ausencia(user.id);
    const fetchImpl = botApi(OK);

    const res = await runTelegramDispatchSweep({ fetchImpl });

    expect(res.errors).toEqual([]);
    const d = await entrega(n.id, "TELEGRAM");
    expect(d).toMatchObject({
      status: "FAILED",
      attempts: MAX_TELEGRAM_ATTEMPTS,
      error: "Usuário sem Telegram conectado",
    });
    // Esgotada: a próxima varredura nem a considera.
    await runTelegramDispatchSweep({
      fetchImpl,
      now: depois(TELEGRAM_RETRY_LEASE_MS * 2),
    });
    expect((await entrega(n.id, "TELEGRAM"))?.attempts).toBe(
      MAX_TELEGRAM_ATTEMPTS,
    );
    expect(logError).not.toHaveBeenCalled();
  });

  it("usuário de IA nunca recebe, mesmo com um chat vinculado à conta", async () => {
    const { user, chatId } = await novoUsuario({ kind: "AI" });
    const n = await ausencia(user.id);
    const fetchImpl = botApi(OK);

    await runTelegramDispatchSweep({ fetchImpl });

    expect(chamadasPara(fetchImpl, chatId)).toHaveLength(0);
    expect(await entrega(n.id, "TELEGRAM")).toMatchObject({
      status: "FAILED",
      attempts: MAX_TELEGRAM_ATTEMPTS,
      error: "Usuário de IA não recebe notificação",
    });
  });

  it("usuário inativo: não entregável", async () => {
    const { user, chatId } = await novoUsuario({ active: false });
    const n = await ausencia(user.id);
    const fetchImpl = botApi(OK);

    await runTelegramDispatchSweep({ fetchImpl });

    expect(chamadasPara(fetchImpl, chatId)).toHaveLength(0);
    expect((await entrega(n.id, "TELEGRAM"))?.error).toBe("Usuário inativo");
  });

  it("403 (bot bloqueado): não entregável, sem retry, e o log não leva o chat", async () => {
    const { user, chatId } = await novoUsuario();
    const n = await ausencia(user.id);
    const fetchImpl = botApi(
      {
        ok: false,
        error_code: 403,
        description: "Forbidden: bot was blocked by the user",
      },
      403,
    );

    await runTelegramDispatchSweep({ fetchImpl });
    await runTelegramDispatchSweep({
      fetchImpl,
      now: depois(TELEGRAM_RETRY_LEASE_MS * 2),
    });

    expect(chamadasPara(fetchImpl, chatId)).toHaveLength(1);
    expect(await entrega(n.id, "TELEGRAM")).toMatchObject({
      status: "FAILED",
      attempts: MAX_TELEGRAM_ATTEMPTS,
    });
    const logs = JSON.stringify(vi.mocked(logWarn).mock.calls);
    expect(logs).not.toContain(String(chatId));
    expect(logs).toContain("403");
  });
});

describe("runTelegramDispatchSweep — falhas recuperáveis e retry", () => {
  it("5xx: falha recuperável; respeita o intervalo e a nova tentativa entrega", async () => {
    const { user, chatId } = await novoUsuario();
    const n = await ausencia(user.id);

    await runTelegramDispatchSweep({
      fetchImpl: botApi({ ok: false, error_code: 502 }, 502),
    });
    expect(await entrega(n.id, "TELEGRAM")).toMatchObject({
      status: "FAILED",
      attempts: 1,
    });

    // Dentro do intervalo: ninguém tenta de novo.
    const cedo = botApi(OK);
    await runTelegramDispatchSweep({ fetchImpl: cedo });
    expect(chamadasPara(cedo, chatId)).toHaveLength(0);

    // Depois do intervalo: entrega.
    const tarde = botApi(OK);
    await runTelegramDispatchSweep({
      fetchImpl: tarde,
      now: depois(TELEGRAM_RETRY_LEASE_MS + 60_000),
    });
    expect(chamadasPara(tarde, chatId)).toHaveLength(1);
    expect((await entrega(n.id, "TELEGRAM"))?.status).toBe("SENT");
  });

  it("rede fora e tempo esgotado: falha recuperável, sem lançar", async () => {
    const { user } = await novoUsuario();
    const n = await ausencia(user.id);
    const fetchImpl: TelegramFetch = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });

    const res = await runTelegramDispatchSweep({ fetchImpl });

    expect(res.errors).toEqual([]);
    expect(await entrega(n.id, "TELEGRAM")).toMatchObject({
      status: "FAILED",
      attempts: 1,
      error: "Falha de rede ao falar com a Bot API.",
    });
  });

  it("tentativas esgotadas: para em 3 e registra como erro só a última", async () => {
    const { user, chatId } = await novoUsuario();
    const n = await ausencia(user.id);
    const fetchImpl = botApi({ ok: false, error_code: 500 }, 500);

    for (let i = 0; i < MAX_TELEGRAM_ATTEMPTS + 2; i++) {
      await runTelegramDispatchSweep({
        fetchImpl,
        now: depois(i * (TELEGRAM_RETRY_LEASE_MS + 60_000)),
      });
    }

    expect(chamadasPara(fetchImpl, chatId)).toHaveLength(MAX_TELEGRAM_ATTEMPTS);
    expect((await entrega(n.id, "TELEGRAM"))?.attempts).toBe(
      MAX_TELEGRAM_ATTEMPTS,
    );
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it("429: falha recuperável e a varredura para — o resto fica para a próxima", async () => {
    const a = await novoUsuario();
    const b = await novoUsuario();
    const na = await ausencia(a.user.id, {
      createdAt: new Date(Date.now() - 30 * 60_000),
    });
    const nb = await ausencia(b.user.id, {
      createdAt: new Date(Date.now() - 25 * 60_000),
    });
    const fetchImpl = botApi(
      {
        ok: false,
        error_code: 429,
        description: "Too Many Requests",
        parameters: { retry_after: 5 },
      },
      429,
    );

    const res = await runTelegramDispatchSweep({ fetchImpl });

    expect(res.halted).toBe("rate_limited");
    expect(await entrega(na.id, "TELEGRAM")).toMatchObject({
      status: "FAILED",
      attempts: 1,
    });
    expect(chamadasPara(fetchImpl, b.chatId)).toHaveLength(0);
    expect(await entrega(nb.id, "TELEGRAM")).toBeNull();
  });

  it("token recusado (401): para a varredura em vez de gastar todas as entregas", async () => {
    const a = await novoUsuario();
    const b = await novoUsuario();
    await ausencia(a.user.id, {
      createdAt: new Date(Date.now() - 30 * 60_000),
    });
    const nb = await ausencia(b.user.id, {
      createdAt: new Date(Date.now() - 25 * 60_000),
    });

    const res = await runTelegramDispatchSweep({
      fetchImpl: botApi({ ok: false, error_code: 401 }, 401),
    });

    expect(res.halted).toBe("bot_unauthorized");
    expect(await entrega(nb.id, "TELEGRAM")).toBeNull();
  });
});

describe("isolamento", () => {
  it("falha do Telegram não afeta o e-mail da mesma notificação", async () => {
    await upsertActivityMonitorSettings(SPACE, 15, 30);
    vi.mocked(sendEmail).mockResolvedValue({
      success: true,
      messageId: "id",
    } as never);
    const { user } = await novoUsuario();
    const n = await ausencia(user.id, {
      createdAt: new Date(Date.now() - 45 * 60_000),
    });

    try {
      await runTelegramDispatchSweep({
        fetchImpl: botApi({ ok: false, error_code: 500 }, 500),
      });
      await runEmailEscalationSweep();

      expect((await entrega(n.id, "TELEGRAM"))?.status).toBe("FAILED");
      expect((await entrega(n.id, "EMAIL"))?.status).toBe("SENT");
    } finally {
      await prisma.activityMonitorSettings
        .deleteMany({ where: { tenantId: TENANT_ID, space: SPACE } })
        .catch(() => {});
    }
  });

  it("sem TELEGRAM_BOT_TOKEN: desligado, nada lido nem gravado", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    const { user } = await novoUsuario();
    const n = await ausencia(user.id);
    const fetchImpl = botApi(OK);

    const res = await runTelegramDispatchSweep({ fetchImpl });

    expect(res).toMatchObject({ disabled: true, checked: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await entrega(n.id, "TELEGRAM")).toBeNull();
  });

  it("trava: sem transporte injetado, nada sai para api.telegram.org", async () => {
    const globalFetch = vi.fn();
    vi.stubGlobal("fetch", globalFetch);
    const { user } = await novoUsuario();
    const n = await ausencia(user.id);

    await runTelegramDispatchSweep();

    expect(globalFetch).not.toHaveBeenCalled();
    expect(takeTelegramGuardAttempts()).toContain("sendMessage");
    expect((await entrega(n.id, "TELEGRAM"))?.status).toBe("FAILED");
  });
});
