/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção deliberada dos demais `*.integration.test.ts` do projeto
 * (dedup por índice único não dá pra provar com mock de Prisma).
 *
 * Cobre o lembrete diário de tarefas atrasadas (Space MyFamily): detecção
 * por `dueDate` vencido + status ativo, dedupKey por tarefa+dia (nunca
 * spam), tarefa sem responsável é pulada, e o escopo deliberado do sweep
 * (só `myfamily` nesta fase — uma tarefa atrasada em outro Space não gera
 * notificação).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- overdue-reminder.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  evaluateOverdueTask,
  runOverdueTaskReminderSweep,
  TASK_OVERDUE_EVENT,
} from "./overdue-reminder";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";
const OTHER_SPACE: SpaceId = "marketing";

const createdUserIds: string[] = [];
const createdTaskIds: string[] = [];

function daysAgo(n: number): Date {
  const d = new Date();
  d.setHours(9, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d;
}

async function createTestUser(
  spaces: SpaceId[] = [SPACE],
  kind: "HUMAN" | "AI" = "HUMAN",
) {
  const user = await prisma.user.create({
    data: {
      email: `overdue-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador de teste (lembrete de atrasadas)",
      role: "colaborador",
      spaces,
      active: true,
      kind,
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createTask(overrides: {
  space?: SpaceId;
  dueDate?: Date | null;
  assigneeId?: string | null;
  status?: "TODO" | "IN_PROGRESS" | "DONE" | "CANCELLED";
  title?: string;
}) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: overrides.space ?? SPACE,
      title: overrides.title ?? `Tarefa de teste (atrasada) ${randomUUID()}`,
      dueDate: overrides.dueDate ?? daysAgo(2),
      assigneeId: overrides.assigneeId ?? null,
      status: overrides.status ?? "TODO",
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

async function getNotifications(userId: string, space: SpaceId) {
  return prisma.notification.findMany({
    where: { userId, space, type: TASK_OVERDUE_EVENT },
    orderBy: { createdAt: "desc" },
  });
}

afterEach(async () => {
  const userIds = createdUserIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  if (userIds.length) {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
});

describe("evaluateOverdueTask — regras de detecção", () => {
  it("1. tarefa atrasada com responsável → NOTIFIED, cria 1 Notification com dedupKey por tarefa+dia", async () => {
    const user = await createTestUser();
    const today = daysAgo(0);
    const task = await createTask({
      assigneeId: user.id,
      dueDate: daysAgo(2),
      title: "Revisar contrato",
    });

    const outcome = await evaluateOverdueTask(
      {
        id: task.id,
        title: task.title,
        space: task.space,
        assigneeId: task.assigneeId,
        dueDate: task.dueDate,
      },
      today,
    );

    expect(outcome).toBe("NOTIFIED");
    const notifications = await getNotifications(user.id, SPACE);
    expect(notifications).toHaveLength(1);
    const n = notifications[0];
    expect(n.title).toBe("Tarefa atrasada");
    expect(n.message).toContain("Revisar contrato");
    expect(n.message).toContain("2 dias");
    expect(n.entityType).toBe("Task");
    expect(n.entityId).toBe(task.id);
    expect(n.dedupKey).toBe(
      `${TASK_OVERDUE_EVENT}:${task.id}:${today.toISOString().slice(0, 10)}`,
    );
  });

  it("2. mesma tarefa avaliada 2x no mesmo dia → 2ª vez é ALREADY_NOTIFIED, sem 2ª Notification", async () => {
    const user = await createTestUser();
    const today = daysAgo(0);
    const task = await createTask({ assigneeId: user.id, dueDate: daysAgo(1) });
    const input = {
      id: task.id,
      title: task.title,
      space: task.space,
      assigneeId: task.assigneeId,
      dueDate: task.dueDate,
    };

    expect(await evaluateOverdueTask(input, today)).toBe("NOTIFIED");
    expect(await evaluateOverdueTask(input, today)).toBe("ALREADY_NOTIFIED");

    expect(await getNotifications(user.id, SPACE)).toHaveLength(1);
  });

  it("2b. Bug-027: a 2ª avaliação do dia não gera erro no banco (sem `prisma:error` de P2002 no log)", async () => {
    const user = await createTestUser();
    const today = daysAgo(0);
    const task = await createTask({ assigneeId: user.id, dueDate: daysAgo(1) });
    const input = {
      id: task.id,
      title: task.title,
      space: task.space,
      assigneeId: task.assigneeId,
      dueDate: task.dueDate,
    };
    expect(await evaluateOverdueTask(input, today)).toBe("NOTIFIED");

    // O Prisma (log: ["error"]) escreve `prisma:error ... Unique constraint
    // failed` no console mesmo quando o caller trata o P2002 — era o que
    // enchia o log da produção a cada varredura de 5 minutos. O método do
    // console usado pelo Prisma varia por caminho; espia os três.
    const spies = (["error", "log", "warn"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    try {
      expect(await evaluateOverdueTask(input, today)).toBe("ALREADY_NOTIFIED");
      const prismaErrors = spies
        .flatMap((s) => s.mock.calls)
        .filter((args) =>
          args.some((a) => String(a).includes("Unique constraint")),
        );
      expect(prismaErrors).toEqual([]);
    } finally {
      for (const s of spies) s.mockRestore();
    }
    expect(await getNotifications(user.id, SPACE)).toHaveLength(1);
  });

  it("3. tarefa sem responsável → SKIPPED_NO_ASSIGNEE, nenhuma Notification", async () => {
    const task = await createTask({ assigneeId: null, dueDate: daysAgo(3) });

    const outcome = await evaluateOverdueTask(
      {
        id: task.id,
        title: task.title,
        space: task.space,
        assigneeId: task.assigneeId,
        dueDate: task.dueDate,
      },
      daysAgo(0),
    );

    expect(outcome).toBe("SKIPPED_NO_ASSIGNEE");
  });

  it("4. mensagem varia no singular quando venceu ontem (1 dia)", async () => {
    const user = await createTestUser();
    const task = await createTask({ assigneeId: user.id, dueDate: daysAgo(1) });

    await evaluateOverdueTask(
      {
        id: task.id,
        title: task.title,
        space: task.space,
        assigneeId: task.assigneeId,
        dueDate: task.dueDate,
      },
      daysAgo(0),
    );

    const [n] = await getNotifications(user.id, SPACE);
    expect(n.message).toContain("venceu ontem");
  });
});

describe("runOverdueTaskReminderSweep — orquestração e escopo por Space", () => {
  it("5. varre tarefas atrasadas do MyFamily e notifica os responsáveis", async () => {
    const user = await createTestUser();
    await createTask({ assigneeId: user.id, dueDate: daysAgo(3) });

    const result = await runOverdueTaskReminderSweep(daysAgo(0));

    expect(result.notified).toBeGreaterThanOrEqual(1);
    expect(result.checked).toBeGreaterThanOrEqual(1);
    expect(await getNotifications(user.id, SPACE)).toHaveLength(1);
  });

  it("6. tarefa concluída (status inativo) não entra na varredura mesmo vencida", async () => {
    const user = await createTestUser();
    const task = await createTask({
      assigneeId: user.id,
      dueDate: daysAgo(5),
      status: "DONE",
    });

    await runOverdueTaskReminderSweep(daysAgo(0));

    expect(await getNotifications(user.id, SPACE)).toHaveLength(0);
    // confirma que a tarefa de fato ficou fora do critério (sanity check).
    const stored = await prisma.task.findUnique({ where: { id: task.id } });
    expect(stored?.status).toBe("DONE");
  });

  it("7. tarefa atrasada em outro Space (fora do escopo desta fase) não é notificada", async () => {
    const user = await createTestUser([OTHER_SPACE]);
    await createTask({
      space: OTHER_SPACE,
      assigneeId: user.id,
      dueDate: daysAgo(4),
    });

    await runOverdueTaskReminderSweep(daysAgo(0));

    expect(await getNotifications(user.id, OTHER_SPACE)).toHaveLength(0);
  });

  it("8. varredura repetida (2 execuções no mesmo dia) não duplica notificação", async () => {
    const user = await createTestUser();
    await createTask({ assigneeId: user.id, dueDate: daysAgo(2) });

    const today = daysAgo(0);
    await runOverdueTaskReminderSweep(today);
    const second = await runOverdueTaskReminderSweep(today);

    expect(second.alreadyNotifiedToday).toBeGreaterThanOrEqual(1);
    expect(await getNotifications(user.id, SPACE)).toHaveLength(1);
  });

  it("9. tarefa atrasada atribuída a usuário de IA não gera notificação; a de humano, sim", async () => {
    const agent = await createTestUser([SPACE], "AI");
    const human = await createTestUser();
    await createTask({ assigneeId: agent.id, dueDate: daysAgo(3) });
    await createTask({ assigneeId: human.id, dueDate: daysAgo(3) });

    await runOverdueTaskReminderSweep(daysAgo(0));

    expect(await getNotifications(agent.id, SPACE)).toHaveLength(0);
    expect(await getNotifications(human.id, SPACE)).toHaveLength(1);
  });
});
