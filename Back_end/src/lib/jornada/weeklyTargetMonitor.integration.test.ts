/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Cobre os itens de teste obrigatórios #10 e #11 do lembrete de meta semanal
 * (Fase 9.2): idempotência (mesma condição na mesma semana nunca notifica
 * duas vezes) e isolamento entre usuários/spaces (a notificação de uma
 * pessoa/space nunca aparece pra outra).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- weeklyTargetMonitor.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import {
  evaluateUserWeeklyTarget,
  WEEKLY_TARGET_EXCEEDED_EVENT,
  WEEKLY_TARGET_COMPLETED_EVENT,
} from "./weeklyTargetMonitor";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

/** Quarta-feira 15h — seguro no meio da semana (Monday-anchored, ver
 *  `daysSinceMonday` em weeklyTargetMonitor.ts) e longe de meia-noite.
 *  `evaluateUserWeeklyTarget` recebe `now` explícito, mas os fixtures abaixo
 *  calculavam `startedAt`/`endedAt` a partir de `Date.now()` real — rodando
 *  perto da virada de semana (ex.: pouco depois da meia-noite de segunda),
 *  "3h atrás" cai no domingo anterior, fora da semana de `now`, e as horas
 *  lançadas somem do total da semana atual (mesmo bug de fundo do fix em
 *  JornadaView.test.tsx: teste dependendo do relógio real sem fixá-lo). */
const NOW = new Date("2026-08-26T15:00:00-03:00");

const createdUserIds: string[] = [];
const createdTaskIds: string[] = [];

async function createTestUser(name: string) {
  const user = await prisma.user.create({
    data: {
      email: `weekly-monitor-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name,
      role: "colaborador",
      spaces: ["marketing", "solar"],
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createTestTask(space: string) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Tarefa monitor ${randomUUID()}`,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

/** workEnd "23:59" evita disparar os lembretes diários (sem hora hoje / fim
 *  de semana com saldo) nestes testes — eles dependem de "já passou do fim
 *  do expediente hoje", quase nunca verdadeiro em CI/dev. Os testes de
 *  BELOW/COMPLETED/EXCEEDED ficam isolados dessa condição de propósito. */
async function createScheduleWithTarget(
  userId: string,
  space: string,
  weeklyTargetMinutes: number,
) {
  await prisma.workSchedule.create({
    data: {
      userId,
      space,
      workDays: [0, 1, 2, 3, 4, 5, 6],
      workStart: "00:00",
      workEnd: "23:59",
      weeklyTargetMinutes,
    },
  });
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  const userIds = createdUserIds.splice(0);
  if (userIds.length) {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const id of userIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
  }
});

describe("evaluateUserWeeklyTarget — Fase 9.2", () => {
  it("10. reminder é idempotente — mesma condição na mesma semana nunca notifica duas vezes", async () => {
    const task = await createTestTask(SPACE);
    const user = await createTestUser("Colaborador Idempotência");
    await createScheduleWithTarget(user.id, SPACE, 60); // meta de 1h
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN",
        seconds: 7200, // 2h — excede a meta de 1h
        startedAt: new Date(NOW.getTime() - 3 * 3_600_000),
        endedAt: new Date(NOW.getTime() - 1 * 3_600_000),
        performedById: user.id,
        createdById: user.id,
      },
    });

    const now = NOW;
    const first = await evaluateUserWeeklyTarget(user.id, SPACE, now);
    expect(first.notified).toContain(WEEKLY_TARGET_EXCEEDED_EVENT);

    const second = await evaluateUserWeeklyTarget(user.id, SPACE, now);
    expect(second.notified).not.toContain(WEEKLY_TARGET_EXCEEDED_EVENT); // já existe pra esta semana

    const count = await prisma.notification.count({
      where: { userId: user.id, type: WEEKLY_TARGET_EXCEEDED_EVENT },
    });
    expect(count).toBe(1); // nunca duplica, mesmo tendo rodado duas vezes
  });

  it("11. reminder não cruza usuários nem spaces", async () => {
    const taskMarketing = await createTestTask(SPACE);

    const userA = await createTestUser("Colaborador A (excedeu)");
    await createScheduleWithTarget(userA.id, SPACE, 60);
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: taskMarketing.id,
        executor: "HUMAN",
        seconds: 7200,
        startedAt: new Date(NOW.getTime() - 3 * 3_600_000),
        endedAt: new Date(NOW.getTime() - 1 * 3_600_000),
        performedById: userA.id,
        createdById: userA.id,
      },
    });

    const userB = await createTestUser("Colaborador B (bateu a meta)");
    await createScheduleWithTarget(userB.id, SPACE, 60);
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: taskMarketing.id,
        executor: "HUMAN",
        seconds: 3600, // exatamente a meta
        startedAt: new Date(NOW.getTime() - 2 * 3_600_000),
        endedAt: new Date(NOW.getTime() - 1 * 3_600_000),
        performedById: userB.id,
        createdById: userB.id,
      },
    });

    const now = NOW;
    const outcomeA = await evaluateUserWeeklyTarget(userA.id, SPACE, now);
    // Mesmo userA, OUTRO space (sem WorkSchedule lá) — nada se aplica.
    const outcomeASolar = await evaluateUserWeeklyTarget(
      userA.id,
      "solar",
      now,
    );
    const outcomeB = await evaluateUserWeeklyTarget(userB.id, SPACE, now);

    expect(outcomeA.notified).toContain(WEEKLY_TARGET_EXCEEDED_EVENT);
    expect(outcomeASolar.notified).toHaveLength(0);
    expect(outcomeB.notified).toContain(WEEKLY_TARGET_COMPLETED_EVENT);
    expect(outcomeB.notified).not.toContain(WEEKLY_TARGET_EXCEEDED_EVENT);

    // No banco: notificação de A nunca aparece pra B, sempre no space certo.
    const notifA = await prisma.notification.findMany({
      where: { userId: userA.id },
    });
    expect(notifA.length).toBeGreaterThan(0);
    expect(notifA.every((n) => n.space === SPACE)).toBe(true);
    expect(notifA.every((n) => n.type !== WEEKLY_TARGET_COMPLETED_EVENT)).toBe(
      true,
    );

    const notifB = await prisma.notification.findMany({
      where: { userId: userB.id },
    });
    expect(notifB.some((n) => n.type === WEEKLY_TARGET_COMPLETED_EVENT)).toBe(
      true,
    );
    expect(notifB.every((n) => n.type !== WEEKLY_TARGET_EXCEEDED_EVENT)).toBe(
      true,
    );
  });

  it("sem meta configurada → nenhuma notificação (Fase 9.2 só se aplica a quem tem weeklyTargetMinutes)", async () => {
    const task = await createTestTask(SPACE);
    const user = await createTestUser("Colaborador Sem Meta Nenhuma");
    // Sem createScheduleWithTarget — getSchedule cai no default (sem meta).
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN",
        seconds: 36_000, // 10h — seria EXCEEDED se houvesse meta pequena
        startedAt: new Date(NOW.getTime() - 2 * 3_600_000),
        endedAt: new Date(NOW.getTime() - 1 * 3_600_000),
        performedById: user.id,
        createdById: user.id,
      },
    });

    const outcome = await evaluateUserWeeklyTarget(user.id, SPACE, new Date());
    expect(outcome.notified).toHaveLength(0);

    const count = await prisma.notification.count({
      where: { userId: user.id },
    });
    expect(count).toBe(0);
  });
});
