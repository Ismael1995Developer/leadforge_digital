/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Auditoria de divergência de KPIs (Dashboard/Relatórios MyFamily): prova
 * que `getPlanejamentosReport` agrega corretamente sobre `ProjectPlan` +
 * `Task.projectPlanId` (nunca `Task.projectName`, que é só compatibilidade
 * de UI — ver nota no schema) e que "atrasada" segue a mesma regra corrigida
 * do relatório de Tarefas (nunca conta prazo de hoje).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- relatorios/planejamentos-report.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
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

import { prisma } from "@backend/lib/prisma";
import type { ProjectComplexity } from "@prisma/client";
import { getActiveSpaceId, getActiveSpace } from "@backend/lib/spaces/server";
import { getSpace } from "@backend/lib/spaces/config";
import { todayDateOnlyUtc } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import { getPlanejamentosReport } from "./planejamentos-report";

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue("myfamily");
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace("myfamily"));
});

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
const TODAY = todayDateOnlyUtc(DEFAULT_TIMEZONE);
const YESTERDAY = new Date(TODAY.getTime() - 24 * 60 * 60 * 1000);

const createdPlanIds: string[] = [];
const createdMeetingIds: string[] = [];
const createdTaskIds: string[] = [];

async function createMeeting() {
  const meeting = await prisma.meeting.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Reunião de planejamento ${randomUUID()}`,
      status: "ENDED",
    },
  });
  createdMeetingIds.push(meeting.id);
  return meeting;
}

async function createPlan(
  meetingId: string,
  startDate: Date,
  endDate: Date,
  overrides: {
    complexity?: ProjectComplexity;
    plannedEstimatedMinutes?: number;
  } = {},
) {
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      origin: "MEETING",
      name: `Plano ${randomUUID()}`,
      startDate,
      endDate,
      complexity: overrides.complexity,
      plannedEstimatedMinutes: overrides.plannedEstimatedMinutes,
    },
  });
  // Vínculo VIVO (Fase C): a reunião aponta pro projeto. O antigo
  // `ProjectPlan.meetingId @unique` deixou de existir, e é por este lado que
  // o relatório descobre a reunião de origem.
  await prisma.meeting.update({
    where: { id: meetingId },
    data: { projectPlanId: plan.id },
  });
  createdPlanIds.push(plan.id);
  return plan;
}

interface TaskOverrides {
  status?: "TODO" | "IN_PROGRESS" | "REVIEW" | "DONE" | "CANCELLED";
  dueDate?: Date | null;
  estimatedMinutes?: number | null;
  trackedSeconds?: number;
}

async function createPlanTask(
  projectPlanId: string,
  overrides: TaskOverrides = {},
) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa do plano ${randomUUID()}`,
      projectPlanId,
      status: overrides.status ?? "TODO",
      dueDate: overrides.dueDate,
      estimatedMinutes: overrides.estimatedMinutes,
      trackedSeconds: overrides.trackedSeconds ?? 0,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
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

describe("getPlanejamentosReport — agregação sobre ProjectPlan (fonte de verdade)", () => {
  it("1. taskCount/doneCount/pendingCount/progressPercent batem com as tarefas reais do plano", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(
      meeting.id,
      new Date("2026-06-01T00:00:00.000Z"),
      new Date("2026-06-15T00:00:00.000Z"),
    );
    await createPlanTask(plan.id, { status: "DONE" });
    await createPlanTask(plan.id, { status: "DONE" });
    await createPlanTask(plan.id, { status: "TODO" });
    await createPlanTask(plan.id, { status: "CANCELLED" });

    const report = await getPlanejamentosReport({ page: 1, pageSize: 20 });
    const row = report.plans.items.find((p) => p.id === plan.id);

    expect(row).toBeDefined();
    expect(row?.taskCount).toBe(4);
    expect(row?.doneCount).toBe(2);
    expect(row?.pendingCount).toBe(1); // 4 - 2 done - 1 cancelled
    expect(row?.progressPercent).toBe(50); // 2/4
    expect(row?.durationDays).toBe(15); // 1..15 de junho, inclusive
  });

  it("2. plano sem NENHUMA tarefa: contadores zerados, progresso null (nunca divide por zero)", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(
      meeting.id,
      new Date("2026-07-01T00:00:00.000Z"),
      new Date("2026-07-07T00:00:00.000Z"),
    );

    const report = await getPlanejamentosReport({ page: 1, pageSize: 20 });
    const row = report.plans.items.find((p) => p.id === plan.id);

    expect(row?.taskCount).toBe(0);
    expect(row?.doneCount).toBe(0);
    expect(row?.progressPercent).toBeNull();
  });

  it("3. 'atrasada' no plano segue a mesma regra corrigida — prazo hoje NÃO conta, ontem conta", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(
      meeting.id,
      new Date("2026-08-01T00:00:00.000Z"),
      new Date("2026-08-31T00:00:00.000Z"),
    );
    await createPlanTask(plan.id, { status: "TODO", dueDate: TODAY });
    await createPlanTask(plan.id, { status: "TODO", dueDate: YESTERDAY });

    const report = await getPlanejamentosReport({ page: 1, pageSize: 20 });
    const row = report.plans.items.find((p) => p.id === plan.id);

    expect(row?.overdueCount).toBe(1);
  });

  it("4. tempo estimado/executado somam Task.estimatedMinutes/trackedSeconds das tarefas do plano", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(
      meeting.id,
      new Date("2026-09-01T00:00:00.000Z"),
      new Date("2026-09-10T00:00:00.000Z"),
    );
    await createPlanTask(plan.id, {
      estimatedMinutes: 60,
      trackedSeconds: 1800,
    });
    await createPlanTask(plan.id, {
      estimatedMinutes: 30,
      trackedSeconds: 900,
    });

    const report = await getPlanejamentosReport({ page: 1, pageSize: 20 });
    const row = report.plans.items.find((p) => p.id === plan.id);

    expect(row?.estimatedMinutes).toBe(90);
    expect(row?.trackedSeconds).toBe(2700);
  });

  it("4b. complexity/plannedEstimatedMinutes (baseline persistida) aparecem no relatório e NUNCA são confundidos com estimatedMinutes (SUM de Task)", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(
      meeting.id,
      new Date("2026-09-01T00:00:00.000Z"),
      new Date("2026-09-10T00:00:00.000Z"),
      { complexity: "MEDIUM", plannedEstimatedMinutes: 1440 }, // 24h
    );
    await createPlanTask(plan.id, { estimatedMinutes: 60 });
    await createPlanTask(plan.id, { estimatedMinutes: 30 });

    const report = await getPlanejamentosReport({ page: 1, pageSize: 20 });
    const row = report.plans.items.find((p) => p.id === plan.id);

    expect(row?.complexity).toBe("MEDIUM");
    expect(row?.plannedEstimatedMinutes).toBe(1440); // baseline persistida
    expect(row?.estimatedMinutes).toBe(90); // SUM(Task.estimatedMinutes) — não é a baseline
  });

  it("4c. plano SEM complexity/plannedEstimatedMinutes (plano antigo): aparecem como null no relatório, nunca um valor inventado", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(
      meeting.id,
      new Date("2026-09-11T00:00:00.000Z"),
      new Date("2026-09-20T00:00:00.000Z"),
    );

    const report = await getPlanejamentosReport({ page: 1, pageSize: 20 });
    const row = report.plans.items.find((p) => p.id === plan.id);

    expect(row?.complexity).toBeNull();
    expect(row?.plannedEstimatedMinutes).toBeNull();
  });

  it("5. reunião de origem aparece pelo título, agora pelo vínculo Meeting.projectPlanId", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(
      meeting.id,
      new Date("2026-10-01T00:00:00.000Z"),
      new Date("2026-10-05T00:00:00.000Z"),
    );

    const report = await getPlanejamentosReport({ page: 1, pageSize: 20 });
    const row = report.plans.items.find((p) => p.id === plan.id);

    expect(row?.meetingTitle).toBe(meeting.title);
  });

  it("6. filtro de período (startDate) exclui plano fora do range pedido", async () => {
    // Uma reunião por plano aqui só para manter os títulos distinguíveis —
    // desde a Fase C um projeto PODE ter várias reuniões.
    const meetingOutOfRange = await createMeeting();
    const meetingInRange = await createMeeting();
    await createPlan(
      meetingOutOfRange.id,
      new Date("2020-01-01T00:00:00.000Z"),
      new Date("2020-01-10T00:00:00.000Z"),
    );
    const inRange = await createPlan(
      meetingInRange.id,
      new Date("2026-11-05T00:00:00.000Z"),
      new Date("2026-11-10T00:00:00.000Z"),
    );

    const report = await getPlanejamentosReport({
      from: "2026-11-01",
      to: "2026-11-30",
      page: 1,
      pageSize: 20,
    });

    expect(report.plans.items.map((p) => p.id)).toEqual([inRange.id]);
  });

  it("7. progresso 0% quando há tarefas mas NENHUMA concluída (nunca null com taskCount > 0)", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(
      meeting.id,
      new Date("2026-12-01T00:00:00.000Z"),
      new Date("2026-12-05T00:00:00.000Z"),
    );
    await createPlanTask(plan.id, { status: "TODO" });
    await createPlanTask(plan.id, { status: "IN_PROGRESS" });

    const report = await getPlanejamentosReport({ page: 1, pageSize: 20 });
    const row = report.plans.items.find((p) => p.id === plan.id);

    expect(row?.taskCount).toBe(2);
    expect(row?.doneCount).toBe(0);
    expect(row?.progressPercent).toBe(0);
  });

  it("8. progresso 100% quando TODAS as tarefas estão concluídas", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(
      meeting.id,
      new Date("2027-01-01T00:00:00.000Z"),
      new Date("2027-01-05T00:00:00.000Z"),
    );
    await createPlanTask(plan.id, { status: "DONE" });
    await createPlanTask(plan.id, { status: "DONE" });

    const report = await getPlanejamentosReport({ page: 1, pageSize: 20 });
    const row = report.plans.items.find((p) => p.id === plan.id);

    expect(row?.progressPercent).toBe(100);
  });
});

describe("getPlanejamentosReport — filtro planId (tela de detalhe)", () => {
  it("9. planId filtra exatamente o plano pedido, com toda a mesma agregação da listagem", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(
      meeting.id,
      new Date("2027-02-01T00:00:00.000Z"),
      new Date("2027-02-10T00:00:00.000Z"),
    );
    await createPlanTask(plan.id, { status: "DONE" });
    await createPlanTask(plan.id, { status: "TODO" });

    const report = await getPlanejamentosReport({
      planId: plan.id,
      page: 1,
      pageSize: 20,
    });

    expect(report.plans.total).toBe(1);
    expect(report.plans.items).toHaveLength(1);
    expect(report.plans.items[0].id).toBe(plan.id);
    expect(report.plans.items[0].taskCount).toBe(2);
    expect(report.plans.items[0].doneCount).toBe(1);
  });

  it("10. planId inexistente devolve lista vazia, nunca lança", async () => {
    const report = await getPlanejamentosReport({
      planId: "id-que-nao-existe",
      page: 1,
      pageSize: 20,
    });

    expect(report.plans.total).toBe(0);
    expect(report.plans.items).toEqual([]);
  });

  it("11. planId de OUTRO tenant nunca vaza (isolamento) — devolve vazio, não o plano de outro tenant", async () => {
    const meeting = await prisma.meeting.create({
      data: {
        tenantId: "outro-tenant",
        space: SPACE,
        title: "Reunião de outro tenant",
        status: "ENDED",
      },
    });
    createdMeetingIds.push(meeting.id);
    const otherTenantPlan = await prisma.projectPlan.create({
      data: {
        tenantId: "outro-tenant",
        space: SPACE,
        meetingId: meeting.id,
        name: "Plano de outro tenant",
        startDate: new Date("2027-03-01T00:00:00.000Z"),
        endDate: new Date("2027-03-05T00:00:00.000Z"),
      },
    });
    createdPlanIds.push(otherTenantPlan.id);

    // A sessão mockada nos testes é sempre tenant "leadforge" (ver mock de
    // @/auth no topo do arquivo) — buscar pelo id de um plano do tenant
    // "outro-tenant" nunca deve encontrar nada.
    const report = await getPlanejamentosReport({
      planId: otherTenantPlan.id,
      page: 1,
      pageSize: 20,
    });

    expect(report.plans.total).toBe(0);
    expect(report.plans.items).toEqual([]);
  });

  it("12. planId de OUTRO Space nunca vaza (isolamento) — devolve vazio, não o plano de 'marketing'", async () => {
    const meeting = await prisma.meeting.create({
      data: {
        tenantId: TENANT_ID,
        space: "marketing",
        title: "Reunião do espaço Marketing",
        status: "ENDED",
      },
    });
    createdMeetingIds.push(meeting.id);
    const marketingPlan = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT_ID,
        space: "marketing",
        meetingId: meeting.id,
        name: "Plano do espaço Marketing",
        startDate: new Date("2027-04-01T00:00:00.000Z"),
        endDate: new Date("2027-04-05T00:00:00.000Z"),
      },
    });
    createdPlanIds.push(marketingPlan.id);

    // getActiveSpace() está mockado como "myfamily" (ver beforeEach) — buscar
    // pelo id de um plano de "marketing" nunca deve encontrar nada.
    const report = await getPlanejamentosReport({
      planId: marketingPlan.id,
      page: 1,
      pageSize: 20,
    });

    expect(report.plans.total).toBe(0);
    expect(report.plans.items).toEqual([]);
  });
});
