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
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  const { getSpace } = await import("@backend/lib/spaces/config");
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("myfamily"),
    getActiveSpace: vi.fn().mockResolvedValue(getSpace("myfamily")),
  };
});

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId, getActiveSpace } from "@backend/lib/spaces/server";
import { getSpace } from "@backend/lib/spaces/config";
import { todayDateOnlyUtc } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import { computeAdherencePercent } from "@backend/lib/tarefas/time";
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
  const status = overrides.status ?? "TODO";
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa relatório ${randomUUID()}`,
      dueDate: overrides.dueDate,
      status,
      assigneeId: overrides.assigneeId,
      priority: overrides.priority ?? "MEDIUM",
      estimatedMinutes: overrides.estimatedMinutes,
      trackedSeconds: overrides.trackedSeconds ?? 0,
      projectPlanId: overrides.projectPlanId,
      // Mesmo carimbo de `createTask` do repositório de Tarefas.
      ...(status === "DONE" ? { completedAt: new Date() } : {}),
      ...(status === "CANCELLED" ? { cancelledAt: new Date() } : {}),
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

  it("7. estimado × executado: estimativa × tempo total das CONCLUÍDAS no período, percentual correto", async () => {
    const user = await createUser("Fixture 7");
    await createTask({
      status: "DONE",
      estimatedMinutes: 60,
      trackedSeconds: 1800,
      assigneeId: user.id,
    }); // 30min de 1h = 50%
    await createTask({
      status: "DONE",
      estimatedMinutes: 60,
      trackedSeconds: 1800,
      assigneeId: user.id,
    });
    // Em aberto: a estimativa dela não entra no "estimado × executado".
    await createTask({
      estimatedMinutes: 600,
      trackedSeconds: 60,
      assigneeId: user.id,
    });

    const report = await reportForUser(user.id);

    expect(report.estimatedSeconds).toBe(2 * 60 * 60);
    expect(report.doneTrackedSeconds).toBe(3600);
    expect(report.adherencePercent).toBe(50);
    // Mesma fórmula compartilhada usada pelo report — nunca duas contas
    // divergentes pra "estimado × executado" (ver lib/tarefas/time.ts).
    expect(
      computeAdherencePercent(
        report.estimatedSeconds,
        report.doneTrackedSeconds,
      ),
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

  it("10. evolução: criadas por createdAt × concluídas por completedAt; o card de concluídas bate com o gráfico", async () => {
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
    // As duas concluídas em março, inclusive a criada em fevereiro.
    expect(r.done).toBe(2);
    expect(r.inProgress).toBe(1);
    // 2 concluídas de 3 na mesa (2 concluídas + 1 em aberto).
    expect(r.completionRatePercent).toBe(67);
    expect(r.granularity).toBe("day");
    const dia = (k: string) => r.evolution.find((p) => p.key === k);
    expect(dia("2018-03-05")).toMatchObject({ created: 2, completed: 0 });
    expect(dia("2018-03-06")).toMatchObject({ created: 0, completed: 1 });
    expect(dia("2018-03-10")).toMatchObject({ created: 0, completed: 1 });
    expect(r.evolution.reduce((s, p) => s + p.completed, 0)).toBe(r.done);
    expect(r.byAssignee).toEqual([
      {
        key: user.id,
        label: "Fixture C3",
        total: 2,
        done: 2,
        pending: 1,
        estimatedSeconds: 3600,
        // Sem apontamento em março (só o acumulado da tarefa).
        trackedSeconds: 0,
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

/**
 * Regressão (2026-10-02): o relatório contava TUDO sobre as tarefas criadas
 * no período. Em outubro, sem tarefa nova, saía zerado — mesmo com uma
 * tarefa de setembro concluída em 02/10 (que o gráfico mostrava), 102 em
 * aberto e 1h de apontamento no mês.
 */
describe("getTarefasReport — indicadores pelo que aconteceu no período", () => {
  const MARCO = { from: "2018-03-01", to: "2018-03-31" };

  function reportMarco(userId: string, extra: { status?: "TODO" } = {}) {
    return getTarefasReport({
      ...MARCO,
      ...extra,
      assigneeId: userId,
      page: 1,
      pageSize: 20,
    });
  }

  async function set(taskId: string, data: Prisma.TaskUncheckedUpdateInput) {
    await prisma.task.update({ where: { id: taskId }, data });
  }

  async function apontar(taskId: string, iso: string, seconds: number) {
    const startedAt = new Date(iso);
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId,
        seconds,
        startedAt,
        endedAt: new Date(startedAt.getTime() + seconds * 1000),
      },
    });
  }

  it("12. mês sem tarefa nova: concluída, pendente e tempo apontado aparecem", async () => {
    const user = await createUser("Fixture mês sem criação");
    const concluida = await createTask({
      assigneeId: user.id,
      status: "DONE",
      createdAt: new Date("2018-02-20T12:00:00.000Z"),
    });
    await set(concluida.id, { completedAt: new Date("2018-03-02T11:00:00Z") });
    await createTask({
      assigneeId: user.id,
      status: "IN_PROGRESS",
      createdAt: new Date("2018-02-10T12:00:00.000Z"),
    });
    // 1h em março; os 10min de abril ficam fora.
    await apontar(concluida.id, "2018-03-02T10:00:00Z", 3600);
    await apontar(concluida.id, "2018-04-02T10:00:00Z", 600);

    const r = await reportMarco(user.id);

    expect(r.totalCreated).toBe(0);
    expect(r.done).toBe(1);
    expect(r.inProgress).toBe(1);
    expect(r.trackedSeconds).toBe(3600);
    expect(r.tasks.total).toBe(1);
    expect(r.tasks.items[0]).toMatchObject({
      id: concluida.id,
      periodSeconds: 3600,
    });
    expect(r.byAssignee).toEqual([
      expect.objectContaining({
        total: 0,
        done: 1,
        pending: 1,
        trackedSeconds: 3600,
      }),
    ]);
  });

  it("13. pendente = em aberto hoje e criada até o fim do período", async () => {
    const user = await createUser("Fixture pendentes");
    await createTask({
      assigneeId: user.id,
      createdAt: new Date("2018-01-10T12:00:00.000Z"),
    });
    // Criada depois do período: não estava na mesa em março.
    await createTask({ assigneeId: user.id });
    // Concluída antes do período: não está mais em aberto.
    await createTask({
      assigneeId: user.id,
      status: "DONE",
      createdAt: new Date("2018-01-10T12:00:00.000Z"),
    });

    const r = await reportMarco(user.id);

    expect(r.inProgress).toBe(1);
  });

  it("14. canceladas no período por cancelledAt; sem data, cai para updatedAt", async () => {
    const user = await createUser("Fixture canceladas");
    const antiga = new Date("2018-01-10T12:00:00.000Z");
    const noPeriodo = await createTask({
      assigneeId: user.id,
      status: "CANCELLED",
      createdAt: antiga,
    });
    await set(noPeriodo.id, { cancelledAt: new Date("2018-03-15T12:00:00Z") });
    const foraDoPeriodo = await createTask({
      assigneeId: user.id,
      status: "CANCELLED",
      createdAt: antiga,
    });
    await set(foraDoPeriodo.id, {
      cancelledAt: new Date("2018-02-15T12:00:00Z"),
    });
    // Cancelada antes da coluna existir: só tem updatedAt.
    const legado = await createTask({
      assigneeId: user.id,
      status: "CANCELLED",
      createdAt: antiga,
    });
    await prisma.$executeRaw`
      UPDATE "Task" SET "cancelledAt" = NULL,
        "updatedAt" = ${new Date("2018-03-20T12:00:00Z")}
      WHERE id = ${legado.id}`;

    const r = await reportMarco(user.id);

    expect(r.cancelled).toBe(2);
    expect(r.tasks.items.map((t) => t.id).sort()).toEqual(
      [noPeriodo.id, legado.id].sort(),
    );
  });

  it("15. filtro de status vale para todos os indicadores, sem ser sobrescrito", async () => {
    const user = await createUser("Fixture filtro status");
    const concluida = await createTask({
      assigneeId: user.id,
      status: "DONE",
      createdAt: new Date("2018-03-05T12:00:00.000Z"),
    });
    await set(concluida.id, { completedAt: new Date("2018-03-06T12:00:00Z") });
    await createTask({
      assigneeId: user.id,
      createdAt: new Date("2018-03-05T12:00:00.000Z"),
    });

    const r = await reportMarco(user.id, { status: "TODO" });

    expect(r.totalCreated).toBe(1);
    expect(r.done).toBe(0);
    expect(r.inProgress).toBe(1);
  });
});
