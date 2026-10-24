/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento (mesma
 * exceção deliberada dos demais `*.integration.test.ts` do projeto).
 *
 * Cobre a Fase 13 (escalada por e-mail da Central de Notificações):
 * elegibilidade por `emailAfterMinutes`, revalidação da ausência antes de
 * enviar (Regra 8), idempotência da entrega (`NotificationDelivery`), retry
 * limitado, resolução de destinatário só pelo `User` persistido, e que falha
 * de SMTP nunca altera `Notification`/`UserActivityAlert`.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- notificacoes/emailDispatch.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// emailDispatch.ts -> activity-monitor.ts -> lib/usuarios/repository ->
// spaces/server -> next/headers — mesmo problema documentado em
// activity-monitor.integration.test.ts. auth() nunca é chamado de fato aqui.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", () => ({ sendEmail: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { sendEmail } from "@backend/lib/email/sender";
import { runEmailEscalationSweep, MAX_EMAIL_ATTEMPTS } from "./emailDispatch";
import {
  buildActivityMissingEvent,
  buildActivityMissingDedupKey,
  upsertActivityMonitorSettings,
  TASK_ACTIVITY_MISSING_EVENT,
} from "@backend/lib/tarefas/activity-monitor";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const EMAIL_AFTER_MINUTES = 30;

const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;

const createdUserIds: string[] = [];

/** Por padrão o usuário de teste TEM a permissão do e-mail de ausência — é o
 *  pré-requisito de qualquer envio (ver email-permissions.ts). Os testes de
 *  permissão passam `emailNotifications: []` ou `kind: "AI"`. */
async function createTestUser(
  overrides: {
    email?: string;
    active?: boolean;
    name?: string;
    kind?: "HUMAN" | "AI";
    emailNotifications?: string[];
  } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: overrides.email ?? `email-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: overrides.name ?? "Colaborador de teste (Fase 13)",
      role: "colaborador",
      spaces: [SPACE],
      active: overrides.active ?? true,
      kind: overrides.kind ?? "HUMAN",
      emailNotifications: overrides.emailNotifications ?? [
        "activity.missing_task",
      ],
    },
  });
  createdUserIds.push(user.id);
  return user;
}

/** Grava a Notification já com o `createdAt`/metadata corretos — direto via
 *  Prisma (não `createNotification`) porque o teste precisa CONTROLAR
 *  `createdAt` pra simular "criada há X minutos", coisa que o repositório
 *  não expõe de propósito (createdAt é sempre `now()` em produção). */
async function createTestNotification(params: {
  userId: string;
  space: SpaceId;
  idleSince: Date;
  createdAt: Date;
}) {
  const event = buildActivityMissingEvent(
    params.userId,
    params.space,
    params.idleSince,
    params.createdAt,
  );
  return prisma.notification.create({
    data: {
      tenantId: TENANT_ID,
      space: params.space,
      userId: params.userId,
      type: TASK_ACTIVITY_MISSING_EVENT,
      title: "Sem atividade registrada",
      message: `Você está em sua jornada e está há ${event.minutesIdle} minutos sem uma tarefa em andamento.`,
      metadata: { minutesIdle: event.minutesIdle, idleSince: event.idleSince },
      dedupKey: buildActivityMissingDedupKey(event),
      createdAt: params.createdAt,
    },
  });
}

async function setAlert(userId: string, space: SpaceId, idleSince: Date) {
  await prisma.userActivityAlert.upsert({
    where: { tenantId_userId_space: { tenantId: TENANT_ID, userId, space } },
    create: {
      tenantId: TENANT_ID,
      userId,
      space,
      idleSince,
      remindedAt: idleSince,
    },
    update: { idleSince, remindedAt: idleSince },
  });
}

async function clearAlert(userId: string, space: SpaceId) {
  await prisma.userActivityAlert.deleteMany({
    where: { tenantId: TENANT_ID, userId, space },
  });
}

async function getDeliveries(notificationId: string) {
  return prisma.notificationDelivery.findMany({ where: { notificationId } });
}

beforeEach(async () => {
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue({ success: true, messageId: "test-id" });
  await upsertActivityMonitorSettings(SPACE, 15, EMAIL_AFTER_MINUTES);
});

afterEach(async () => {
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
  await prisma.activityMonitorSettings
    .deleteMany({ where: { tenantId: TENANT_ID, space: SPACE } })
    .catch(() => {});
  vi.restoreAllMocks();
});

describe("runEmailEscalationSweep — escalada por e-mail (Fase 13)", () => {
  it("1. notificação recém-criada (ainda dentro de emailAfterMinutes) → ainda não envia", async () => {
    const user = await createTestUser();
    const now = new Date();
    await setAlert(user.id, SPACE, now);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince: now,
      createdAt: now, // recém-criada
    });

    const result = await runEmailEscalationSweep(now);

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(await getDeliveries(notification.id)).toHaveLength(0);
    expect(result.sent).toBe(0);
  });

  it("2. tempo de escalada atingido → envia e marca SENT", async () => {
    const user = await createTestUser();
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(user.id, SPACE, idleSince);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince, // 40min atrás > 30min de emailAfterMinutes
    });

    const result = await runEmailEscalationSweep(now);

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][0]).toMatchObject({ to: user.email });
    const deliveries = await getDeliveries(notification.id);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].status).toBe("SENT");
    expect(deliveries[0].channel).toBe("EMAIL");
    expect(deliveries[0].deliveredAt).not.toBeNull();
    expect(result.sent).toBe(1);
  });

  it("3. timer HUMAN retomado antes do limite → não envia e-mail velho", async () => {
    const user = await createTestUser();
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });
    // Retomou: o alerta foi apagado (mesmo efeito de iniciar HUMAN — ver
    // clearActivityAlert em activity-monitor.ts). NÃO apaga a Notification.
    await clearAlert(user.id, SPACE);

    const result = await runEmailEscalationSweep(now);

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(await getDeliveries(notification.id)).toHaveLength(0);
    expect(result.skipped).toBeGreaterThanOrEqual(1);
    // A Notification interna continua existindo — só o e-mail não sai.
    const stillThere = await prisma.notification.findUnique({
      where: { id: notification.id },
    });
    expect(stillThere).not.toBeNull();
  });

  it("4. exatamente 1 NotificationDelivery por Notification+EMAIL", async () => {
    const user = await createTestUser();
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(user.id, SPACE, idleSince);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });

    await runEmailEscalationSweep(now);

    const deliveries = await getDeliveries(notification.id);
    expect(deliveries).toHaveLength(1);
  });

  it("5. cron repetido não duplica o envio", async () => {
    const user = await createTestUser();
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(user.id, SPACE, idleSince);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });

    await runEmailEscalationSweep(now);
    const secondRun = await runEmailEscalationSweep(
      new Date(now.getTime() + 60_000),
    );

    expect(sendEmailMock).toHaveBeenCalledTimes(1); // não dobrou
    expect(secondRun.sent).toBe(0);
    expect(await getDeliveries(notification.id)).toHaveLength(1);
  });

  it("6. falha do SMTP → FAILED, com 1 tentativa registrada", async () => {
    sendEmailMock.mockResolvedValue({
      success: false,
      error: "Timeout ao conectar no SMTP",
    });
    const user = await createTestUser();
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(user.id, SPACE, idleSince);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });

    const result = await runEmailEscalationSweep(now);

    const deliveries = await getDeliveries(notification.id);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].status).toBe("FAILED");
    expect(deliveries[0].attempts).toBe(1);
    expect(deliveries[0].error).toContain("SMTP");
    expect(result.failed).toBe(1);
  });

  it("7. retry posterior (SMTP volta a funcionar) → SENT", async () => {
    sendEmailMock.mockResolvedValueOnce({
      success: false,
      error: "Timeout ao conectar no SMTP",
    });
    const user = await createTestUser();
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(user.id, SPACE, idleSince);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });

    await runEmailEscalationSweep(now); // falha
    sendEmailMock.mockResolvedValue({ success: true, messageId: "retry-ok" });
    await runEmailEscalationSweep(new Date(now.getTime() + 60_000)); // retry

    const deliveries = await getDeliveries(notification.id);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].status).toBe("SENT");
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
  });

  it(`8. máximo de ${MAX_EMAIL_ATTEMPTS} tentativas respeitado — para de tentar depois`, async () => {
    sendEmailMock.mockResolvedValue({
      success: false,
      error: "Timeout ao conectar no SMTP",
    });
    const user = await createTestUser();
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(user.id, SPACE, idleSince);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });

    for (let i = 0; i < MAX_EMAIL_ATTEMPTS; i++) {
      await runEmailEscalationSweep(new Date(now.getTime() + i * 60_000));
    }
    expect(sendEmailMock).toHaveBeenCalledTimes(MAX_EMAIL_ATTEMPTS);

    // Mais uma varredura: já esgotou — nem tenta de novo.
    await runEmailEscalationSweep(
      new Date(now.getTime() + MAX_EMAIL_ATTEMPTS * 60_000),
    );
    expect(sendEmailMock).toHaveBeenCalledTimes(MAX_EMAIL_ATTEMPTS); // não subiu

    const deliveries = await getDeliveries(notification.id);
    expect(deliveries[0].attempts).toBe(MAX_EMAIL_ATTEMPTS);
    expect(deliveries[0].status).toBe("FAILED");
  });

  it("9. usuário sem e-mail cadastrado → não envia (defensivo — schema hoje exige e-mail, mas nunca confia em metadata)", async () => {
    const user = await createTestUser();
    // Simula "sem e-mail" direto no banco (bypassa a validação da Central de
    // Usuários, que sempre exige e-mail — este é um guard defensivo, não um
    // caminho alcançável pelo CRUD normal).
    await prisma.user.update({ where: { id: user.id }, data: { email: "" } });
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(user.id, SPACE, idleSince);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });

    const result = await runEmailEscalationSweep(now);

    expect(sendEmailMock).not.toHaveBeenCalled();
    const deliveries = await getDeliveries(notification.id);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].status).toBe("FAILED");
    expect(deliveries[0].attempts).toBe(MAX_EMAIL_ATTEMPTS); // esgotado de propósito, não é transitório
    expect(deliveries[0].error).toMatch(/e-mail/i);
    expect(result.skipped).toBe(1);
  });

  it("10. usuário inativo → não envia", async () => {
    const user = await createTestUser({ active: false });
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(user.id, SPACE, idleSince);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });

    const result = await runEmailEscalationSweep(now);

    expect(sendEmailMock).not.toHaveBeenCalled();
    const deliveries = await getDeliveries(notification.id);
    expect(deliveries[0].status).toBe("FAILED");
    expect(deliveries[0].error).toMatch(/inativo/i);
    expect(result.skipped).toBe(1);
  });

  it("11. Notification e UserActivityAlert continuam intactos se o e-mail falhar", async () => {
    sendEmailMock.mockResolvedValue({
      success: false,
      error: "Timeout ao conectar no SMTP",
    });
    const user = await createTestUser();
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(user.id, SPACE, idleSince);
    const notification = await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });
    const alertBefore = await prisma.userActivityAlert.findUnique({
      where: {
        tenantId_userId_space: {
          tenantId: TENANT_ID,
          userId: user.id,
          space: SPACE,
        },
      },
    });

    await runEmailEscalationSweep(now);

    const notificationAfter = await prisma.notification.findUnique({
      where: { id: notification.id },
    });
    const alertAfter = await prisma.userActivityAlert.findUnique({
      where: {
        tenantId_userId_space: {
          tenantId: TENANT_ID,
          userId: user.id,
          space: SPACE,
        },
      },
    });
    expect(notificationAfter).toMatchObject({
      title: notification.title,
      message: notification.message,
      readAt: null,
    });
    expect(alertAfter?.remindedAt?.toISOString()).toBe(
      alertBefore?.remindedAt?.toISOString(),
    );
    expect(alertAfter?.idleSince.toISOString()).toBe(
      alertBefore?.idleSince.toISOString(),
    );
  });

  it("12. falha registrada no log técnico não inclui o e-mail do usuário nem o texto completo do e-mail", async () => {
    sendEmailMock.mockResolvedValue({
      success: false,
      error: "Timeout ao conectar no SMTP",
    });
    const user = await createTestUser();
    const now = new Date();
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(user.id, SPACE, idleSince);
    await createTestNotification({
      userId: user.id,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });

    const before = new Date();
    await runEmailEscalationSweep(now);

    const logs = await prisma.technicalLogEvent.findMany({
      where: {
        scope: "tarefas",
        action: "notification-email",
        createdAt: { gte: before },
      },
    });
    expect(logs.length).toBeGreaterThan(0);
    for (const log of logs) {
      const serialized = JSON.stringify(log);
      expect(serialized).not.toContain(user.email);
      expect(serialized).not.toContain("Abrir Meu Dia"); // nunca o corpo do e-mail
      expect(log.userId).toBe(user.id); // só o id interno, nunca o e-mail
    }
  });
});

describe("runEmailEscalationSweep — permissão por usuário", () => {
  /** Ausência já elegível à escalada (criada há 40 min, alerta ainda aberto). */
  async function ausenciaElegivel(userId: string, now: Date) {
    const idleSince = new Date(now.getTime() - 40 * 60_000);
    await setAlert(userId, SPACE, idleSince);
    return createTestNotification({
      userId,
      space: SPACE,
      idleSince,
      createdAt: idleSince,
    });
  }

  it("usuário SEM a permissão não recebe: nenhum e-mail, entrega não entregável", async () => {
    const user = await createTestUser({ emailNotifications: [] });
    const now = new Date();
    const notification = await ausenciaElegivel(user.id, now);

    const result = await runEmailEscalationSweep(now);

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(result.sent).toBe(0);
    const [delivery] = await getDeliveries(notification.id);
    expect(delivery).toMatchObject({
      status: "FAILED",
      attempts: MAX_EMAIL_ATTEMPTS,
      error: "Notificação por e-mail não habilitada para o usuário",
    });
  });

  it("permissão de OUTRO lembrete não libera este e-mail", async () => {
    const user = await createTestUser({
      emailNotifications: ["editorial.reminder"],
    });
    const now = new Date();
    await ausenciaElegivel(user.id, now);

    await runEmailEscalationSweep(now);

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("usuário de IA nunca recebe, mesmo com a permissão gravada no banco", async () => {
    const user = await createTestUser({
      kind: "AI",
      emailNotifications: ["activity.missing_task"],
    });
    const now = new Date();
    const notification = await ausenciaElegivel(user.id, now);

    const result = await runEmailEscalationSweep(now);

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(result.sent).toBe(0);
    const [delivery] = await getDeliveries(notification.id);
    expect(delivery.error).toBe("Usuário de IA não recebe notificação");
  });

  it("habilitar a permissão DEPOIS não dispara o lembrete da ausência antiga", async () => {
    const user = await createTestUser({ emailNotifications: [] });
    const now = new Date();
    const notification = await ausenciaElegivel(user.id, now);
    await runEmailEscalationSweep(now);

    await prisma.user.update({
      where: { id: user.id },
      data: { emailNotifications: ["activity.missing_task"] },
    });
    const again = await runEmailEscalationSweep(now);

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(again.sent).toBe(0);
    const deliveries = await getDeliveries(notification.id);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].status).toBe("FAILED");
  });

  it("só o habilitado recebe quando há dois usuários ociosos", async () => {
    const enabled = await createTestUser();
    const disabled = await createTestUser({ emailNotifications: [] });
    const now = new Date();
    await ausenciaElegivel(enabled.id, now);
    await ausenciaElegivel(disabled.id, now);

    const result = await runEmailEscalationSweep(now);

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][0]).toMatchObject({ to: enabled.email });
    expect(result.sent).toBe(1);
  });
});
