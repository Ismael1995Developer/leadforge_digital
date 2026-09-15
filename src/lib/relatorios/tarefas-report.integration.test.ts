/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Auditoria de divergência de KPIs (Dashboard/Relatórios MyFamily): prova
 * que "atrasada" nunca conta tarefa com prazo HOJE (bug encontrado: o
 * relatório usava `endOfToday()`, um dia adiantado demais — ver
 * classify-hours.test.ts pro caso mais extremo, perto da meia-noite) e que
 * o filtro de período/usuário/prioridade funciona sobre dados reais.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- relatorios/tarefas-report.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// `getTarefasReport` chama `getActiveSpace()` (não `getActiveSpaceId()`
// direto, diferente de jornada/repository.ts) — `getActiveSpace` resolve
// `cookies()` internamente pela SUA PRÓPRIA referência de módulo, então
// mockar só `getActiveSpaceId` não basta (o binding interno não muda);
// precisa mockar `getActiveSpace` também, devolvendo o config real via
// `getSpace` (puro, sem I/O).
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  const { getSpace } = await import("@/lib/spaces/config");
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("myfamily"),
    getActiveSpace: vi.fn().mockResolvedValue(getSpace("myfamily")),
  };
});

import { prisma } from "@/lib/prisma";
import { getActiveSpaceId, getActiveSpace } from "@/lib/spaces/server";
import { getSpace } from "@/lib/spaces/config";
import { todayDateOnlyUtc } from "@/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@/lib/usuarios/schedule";
import { computeAdherencePercent } from "@/lib/tarefas/time";
import { getTarefasReport } from "./tarefas-report";

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue("myfamily");
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace("myfamily"));
});

const TENANT_ID = "leadforge";
const SPACE = "myfamily";

const createdTaskIds: string[] = [];
const createdUserIds: string[] = [];

/** "Hoje"/"ontem"/"amanhã" (data pura, meia-noite UTC — mesma convenção de
 *  `Task.dueDate`) a partir do relógio real, mas resolvido em BRT — nunca
 *  `new Date()` puro (ver nota em jornada/repository.integration.test.ts). */
const TODAY = todayDateOnlyUtc(DEFAULT_TIMEZONE);
const YESTERDAY = new Date(TODAY.getTime() - 24 * 60 * 60 * 1000);
const TOMORROW = new Date(TODAY.getTime() + 24 * 60 * 60 * 1000);

async function createUser(name: string) {
  const user = await prisma.user.create({
    data: {
      email: `relatorios-tarefas-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name,
      role: "colaborador",
      spaces: [SPACE],
    },
  });
  createdUserIds.push(user.id);
  return user;
}

interface TaskOverrides {
  dueDate?: Date | null;
  status?: "TODO" | "IN_PROGRESS" | "REVIEW" | "DONE" | "CANCELLED";
  assigneeId?: string | null;
  priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  estimatedMinutes?: number | null;
  trackedSeconds?: number;
  createdAt?: Date;
  projectPlanId?: string | null;
}

async function createTask(overrides: TaskOverrides = {}) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa relatório ${randomUUID()}`,
      dueDate: overrides.dueDate,
      status: overrides.status ?? "TODO",
      assigneeId: overrides.assigneeId,
      priority: overrides.priority ?? "MEDIUM",
      estimatedMinutes: overrides.estimatedMinutes,
      trackedSeconds: overrides.trackedSeconds ?? 0,
      projectPlanId: overrides.projectPlanId,
    },
  });
  if (overrides.createdAt) {
    await prisma.task.update({
      where: { id: task.id },
      data: { createdAt: overrides.createdAt },
    });
  }
  createdTaskIds.push(task.id);
  return task;
}

const createdPlanIds: string[] = [];
const createdMeetingIds: string[] = [];

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  const userIds = createdUserIds.splice(0);
  for (const id of userIds) {
    await prisma.user.delete({ where: { id } }).catch(() => {});
  }
  const planIds = createdPlanIds.splice(0);
  if (planIds.length) {
    await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  }
  const meetingIds = createdMeetingIds.splice(0);
  if (meetingIds.length) {
    await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
  }
  vi.restoreAllMocks();
});

/** Plano de projeto mínimo (com a reunião obrigatória) — usado só pelo teste
 *  do filtro `projectPlanId` (reaproveitado pelo detalhe do Planejamento). */
async function createProjectPlan() {
  const meeting = await prisma.meeting.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Reunião ${randomUUID()}`,
      status: "ENDED",
    },
  });
  createdMeetingIds.push(meeting.id);
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      meetingId: meeting.id,
      name: `Plano ${randomUUID()}`,
      startDate: new Date("2027-05-01T00:00:00.000Z"),
      endDate: new Date("2027-05-10T00:00:00.000Z"),
    },
  });
  createdPlanIds.push(plan.id);
  return plan;
}

/** Período amplo o bastante pra cobrir qualquer `createdAt` de teste (as
 *  tasks são criadas "agora"); a asserção real está nos números, não no
 *  tamanho do período. */
function wideRange() {
  const from = new Date(Date.now() - 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const to = new Date(Date.now() + 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  return { from, to };
}

/**
 * Relatório restrito a UM usuário dedicado (criado por `createUser`, id
 * `randomUUID` fresco) — isolamento real contra corrida entre arquivos, não
 * "antes/depois": `myfamily` é compartilhado por outros arquivos desta
 * auditoria (`jornada/repository.dayseries.integration`,
 * `relatorios/planejamentos-report.integration`), rodando em paralelo contra
 * o mesmo Postgres. Nenhuma fixture de outro teste pode ter `assigneeId`
 * igual ao usuário deste teste, então o valor absoluto é sempre exato.
 */
function reportForUser(userId: string) {
  return getTarefasReport({
    ...wideRange(),
    assigneeId: userId,
    page: 1,
    pageSize: 20,
  });
}

describe("getTarefasReport — 'atrasada' nunca conta prazo de hoje (regressão do bug encontrado)", () => {
  it("1. tarefa ativa com prazo HOJE não é atrasada", async () => {
    const user = await createUser("Fixture 1");
    await createTask({ dueDate: TODAY, status: "TODO", assigneeId: user.id });

    const report = await reportForUser(user.id);

    expect(report.overdue).toBe(0);
  });

  it("2. tarefa ativa com prazo ONTEM é atrasada", async () => {
    const user = await createUser("Fixture 2");
    await createTask({
      dueDate: YESTERDAY,
      status: "TODO",
      assigneeId: user.id,
    });

    const report = await reportForUser(user.id);

    expect(report.overdue).toBe(1);
  });

  it("3. tarefa ATRASADA mas já CONCLUÍDA não conta como atrasada", async () => {
    const user = await createUser("Fixture 3");
    await createTask({
      dueDate: YESTERDAY,
      status: "DONE",
      assigneeId: user.id,
    });

    const report = await reportForUser(user.id);

    expect(report.overdue).toBe(0);
    expect(report.done).toBe(1);
  });

  it("4. tarefa com prazo AMANHÃ não é atrasada", async () => {
    const user = await createUser("Fixture 4");
    await createTask({
      dueDate: TOMORROW,
      status: "TODO",
      assigneeId: user.id,
    });

    const report = await reportForUser(user.id);

    expect(report.overdue).toBe(0);
  });
});

describe("getTarefasReport — filtros e agregados sobre dados reais", () => {
  it("5. filtro de usuário (responsável) restringe ao conjunto certo", async () => {
    const alice = await createUser("Alice Teste");
    const bob = await createUser("Bob Teste");
    await createTask({ assigneeId: alice.id });
    await createTask({ assigneeId: bob.id });
    await createTask({ assigneeId: bob.id });

    const aliceReport = await reportForUser(alice.id);
    const bobReport = await reportForUser(bob.id);

    expect(aliceReport.totalCreated).toBe(1);
    expect(bobReport.totalCreated).toBe(2);
  });

  it("6. filtro de período (createdAt) exclui tarefa criada fora do range", async () => {
    const user = await createUser("Fixture 6");
    // Fora do range: criada há 40 dias.
    const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    await createTask({ createdAt: oldDate, assigneeId: user.id });
    // Dentro do range.
    await createTask({ assigneeId: user.id });

    const report = await reportForUser(user.id);

    expect(report.totalCreated).toBe(1);
  });

  it("7. estimado × executado: soma Task.estimatedMinutes/trackedSeconds do conjunto filtrado, percentual correto", async () => {
    const user = await createUser("Fixture 7");
    await createTask({
      estimatedMinutes: 60,
      trackedSeconds: 1800,
      assigneeId: user.id,
    }); // 30min de 1h = 50%
    await createTask({
      estimatedMinutes: 60,
      trackedSeconds: 1800,
      assigneeId: user.id,
    });

    const report = await reportForUser(user.id);

    expect(report.estimatedSeconds).toBe(2 * 60 * 60);
    expect(report.trackedSeconds).toBe(3600);
    expect(report.adherencePercent).toBe(50);
    // Mesma fórmula compartilhada usada pelo report — nunca duas contas
    // divergentes pra "estimado × executado" (ver lib/tarefas/time.ts).
    expect(
      computeAdherencePercent(report.estimatedSeconds, report.trackedSeconds),
    ).toBe(report.adherencePercent);
  });

  it("8. done/inProgress/cancelled batem com o status real de cada tarefa (mesma fórmula de dashboard/kpis.ts)", async () => {
    const user = await createUser("Fixture 8");
    await createTask({ status: "DONE", assigneeId: user.id });
    await createTask({ status: "CANCELLED", assigneeId: user.id });
    await createTask({ status: "TODO", assigneeId: user.id });
    await createTask({ status: "IN_PROGRESS", assigneeId: user.id });

    const report = await reportForUser(user.id);

    expect(report.totalCreated).toBe(4);
    expect(report.done).toBe(1);
    expect(report.cancelled).toBe(1);
    expect(report.inProgress).toBe(2);
  });

  it("9. filtro projectPlanId (usado pelo detalhe do Planejamento) traz só as tarefas DAQUELE plano", async () => {
    const plan = await createProjectPlan();
    const other = await createProjectPlan();
    await createTask({ projectPlanId: plan.id });
    await createTask({ projectPlanId: plan.id, status: "DONE" });
    await createTask({ projectPlanId: other.id }); // não deve aparecer
    await createTask(); // sem plano — não deve aparecer

    const report = await getTarefasReport({
      from: "2000-01-01",
      to: "2099-12-31",
      projectPlanId: plan.id,
      page: 1,
      pageSize: 20,
    });

    expect(report.tasks.total).toBe(2);
    expect(
      report.tasks.items.every((t) => t.projectPlanName === plan.name),
    ).toBe(true);
  });
});

describe("getTarefasReport — Fase C3 (evolução e cortes)", () => {
  async function concluidaEm(taskId: string, iso: string) {
    await prisma.task.update({
      where: { id: taskId },
      data: { completedAt: new Date(iso) },
    });
  }

  it("10. evolução: criadas por createdAt × concluídas por completedAt, taxa de conclusão e por responsável", async () => {
    const user = await createUser("Fixture C3");
    const a = await createTask({
      assigneeId: user.id,
      status: "DONE",
      createdAt: new Date("2018-03-05T12:00:00.000Z"),
      estimatedMinutes: 60,
      trackedSeconds: 1800,
    });
    await concluidaEm(a.id, "2018-03-06T15:00:00.000Z");
    await createTask({
      assigneeId: user.id,
      createdAt: new Date("2018-03-05T13:00:00.000Z"),
    });
    // Criada em fevereiro, concluída em março: só na série de concluídas.
    const b = await createTask({
      assigneeId: user.id,
      status: "DONE",
      createdAt: new Date("2018-02-20T12:00:00.000Z"),
    });
    await concluidaEm(b.id, "2018-03-10T12:00:00.000Z");

    const r = await getTarefasReport({
      from: "2018-03-01",
      to: "2018-03-31",
      assigneeId: user.id,
      page: 1,
      pageSize: 20,
    });

    expect(r.totalCreated).toBe(2);
    expect(r.completionRatePercent).toBe(50);
    expect(r.granularity).toBe("day");
    const dia = (k: string) => r.evolution.find((p) => p.key === k);
    expect(dia("2018-03-05")).toMatchObject({ created: 2, completed: 0 });
    expect(dia("2018-03-06")).toMatchObject({ created: 0, completed: 1 });
    expect(dia("2018-03-10")).toMatchObject({ created: 0, completed: 1 });
    expect(r.byAssignee).toEqual([
      {
        key: user.id,
        label: "Fixture C3",
        total: 2,
        done: 1,
        pending: 1,
        estimatedSeconds: 3600,
        trackedSeconds: 1800,
      },
    ]);
    expect(r.byProject).toEqual([
      expect.objectContaining({ key: null, label: "Sem projeto", total: 2 }),
    ]);
  });

  it("11. ano inteiro: Jan..Dez com duas queries agrupadas (sem uma por mês)", async () => {
    const user = await createUser("Fixture C3 ano");
    await createTask({
      assigneeId: user.id,
      createdAt: new Date("2018-07-15T12:00:00.000Z"),
    });
    const spy = vi.spyOn(prisma, "$queryRaw");
    const r = await getTarefasReport({
      from: "2018-01-01",
      to: "2018-12-31",
      assigneeId: user.id,
      page: 1,
      pageSize: 20,
    });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(r.evolution).toHaveLength(12);
    expect(r.evolution[6]).toMatchObject({ label: "Jul", created: 1 });
  });
});
