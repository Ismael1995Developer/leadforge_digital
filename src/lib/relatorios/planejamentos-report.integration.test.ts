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

async function createPlan(meetingId: string, startDate: Date, endDate: Date) {
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      meetingId,
      name: `Plano ${randomUUID()}`,
      startDate,
      endDate,
    },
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

  it("5. reunião de origem aparece pelo título (meetingId sempre existe — ProjectPlan.meetingId é obrigatório)", async () => {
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
    // Cada ProjectPlan exige sua PRÓPRIA reunião (meetingId é @unique).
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
});
