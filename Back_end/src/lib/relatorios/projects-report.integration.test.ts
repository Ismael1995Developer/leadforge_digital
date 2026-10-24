/**
 * Relatório de Projetos contra Postgres real (TEST_DATABASE_URL).
 *
 * Projetos são criados "agora" por várias suítes; para os totais não
 * dependerem delas, os cenários filtram por um colaborador criado aqui (o
 * relatório lista os projetos em que ele tem tarefa planejada) ou por um
 * projeto específico.
 *
 * Como rodar localmente:
 *   npm run test -- relatorios/projects-report.integration
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import { zonedDate } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import {
  completeProjectPlanStage,
  createProjectPlan,
} from "@backend/lib/planejamentos/repository";
import { getProjectOperationalSummary } from "@backend/lib/planejamentos/operational-summary";
import type { ReportContext } from "./context";
import { getProjectsReport } from "./projects-report";
import { getExecutiveReport } from "./executive-report";

const TENANT = "leadforge";
const SPACE = "myfamily";

const ctx = (isAdmin: boolean): ReportContext => ({
  tenantId: TENANT,
  space: getSpace(SPACE),
  viewerId: "projects-report-viewer",
  isAdmin,
  now: new Date(),
});

function hojeStr(): string {
  const { year, month, day } = zonedDate(new Date(), DEFAULT_TIMEZONE);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
const PERIODO = () => ({ from: hojeStr(), to: hojeStr() });

const planIds: string[] = [];
const taskIds: string[] = [];
const ticketIds: string[] = [];
const userIds: string[] = [];
let seq = 930_000 + Math.floor(Math.random() * 40_000);

let colaborador: string;
let beta: { id: string; name: string };
let concluido: { id: string };

const ORDEM = [
  "BACKLOG",
  "PLANNING",
  "DEVELOPMENT",
  "QA",
  "BETA",
  "WARRANTY",
  "CLOSING",
] as const;

async function avancarAte(planId: string, code: (typeof ORDEM)[number]) {
  for (const c of ORDEM) {
    await completeProjectPlanStage(planId, c);
    if (c === code) return;
  }
}

async function tarefa(data: {
  projectPlanId: string;
  status?: "TODO" | "DONE";
  assigneeId?: string;
  trackedSeconds?: number;
}) {
  const t = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `Planejada ${randomUUID()}`,
      projectPlanId: data.projectPlanId,
      status: data.status ?? "TODO",
      assigneeId: data.assigneeId ?? null,
      estimatedMinutes: 60,
      trackedSeconds: data.trackedSeconds ?? 0,
      // Mesmo carimbo de `createTask` do repositório: o Executivo conta
      // concluídas pela data de conclusão.
      ...(data.status === "DONE" ? { completedAt: new Date() } : {}),
    },
    select: { id: true },
  });
  taskIds.push(t.id);
}

async function chamadoVinculado(data: {
  projectPlanId: string;
  workKind: "BUG" | "IMPROVEMENT";
  billingKind: "NON_BILLABLE_PROJECT" | "BILLABLE";
  trackedSeconds: number;
  estimatedAmountCents?: number;
}) {
  seq += 1;
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `Chamado ${randomUUID()}`,
      trackedSeconds: data.trackedSeconds,
    },
    select: { id: true },
  });
  taskIds.push(task.id);
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      number: seq,
      code: `PR-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
      projectPlanId: data.projectPlanId,
      projectLinkState: "APPROVED",
      projectStageCodeAtLink: "BETA",
      workKind: data.workKind,
      billingKind: data.billingKind,
      triageState: "READY",
      estimatedAmountCents: data.estimatedAmountCents ?? null,
    },
  });
  ticketIds.push(ticket.id);
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: ticket.id },
  });
  return ticket;
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: {
      email: `projects-report-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Dev Relatório",
      role: "colaborador",
      spaces: [SPACE],
    },
  });
  userIds.push(user.id);
  colaborador = user.id;

  // Chamado que ORIGINOU um projeto — nunca conta como correção.
  seq += 1;
  const origem = await prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      number: seq,
      code: `PR-${seq}`,
      type: "solicitacao",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      billingKind: "BILLABLE",
      estimatedAmountCents: 777700,
    },
  });
  ticketIds.push(origem.id);

  const p = await createProjectPlan(
    {
      name: `Projeto Beta ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-12-01T00:00:00.000Z"),
      betaReserveMinutes: 180,
      originTicketId: origem.id,
    },
    "MANUAL",
    undefined,
    SPACE,
  );
  planIds.push(p.id);
  beta = { id: p.id, name: p.name };
  await avancarAte(p.id, "QA");
  await tarefa({ projectPlanId: p.id, status: "DONE", trackedSeconds: 1800 });
  await tarefa({ projectPlanId: p.id, assigneeId: user.id });
  await chamadoVinculado({
    projectPlanId: p.id,
    workKind: "BUG",
    billingKind: "NON_BILLABLE_PROJECT",
    trackedSeconds: 3600,
  });
  await chamadoVinculado({
    projectPlanId: p.id,
    workKind: "IMPROVEMENT",
    billingKind: "BILLABLE",
    trackedSeconds: 600,
    estimatedAmountCents: 45000,
  });

  const c = await createProjectPlan(
    {
      name: `Projeto concluído ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
    },
    "MANUAL",
    undefined,
    SPACE,
  );
  planIds.push(c.id);
  concluido = { id: c.id };
  await tarefa({ projectPlanId: c.id, status: "DONE", assigneeId: user.id });
  await avancarAte(c.id, "CLOSING");

  // Projeto sem tarefa do colaborador: fica fora do filtro por colaborador.
  const outro = await createProjectPlan(
    {
      name: `Projeto alheio ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
    },
    "MANUAL",
    undefined,
    SPACE,
  );
  planIds.push(outro.id);
});

afterAll(async () => {
  await prisma.task.updateMany({
    where: { id: { in: taskIds } },
    data: { ticketId: null },
  });
  await prisma.projectPlan.updateMany({
    where: { id: { in: planIds } },
    data: { originTicketId: null },
  });
  await prisma.ticket.deleteMany({ where: { id: { in: ticketIds } } });
  await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  await prisma.projectPlanStage.deleteMany({
    where: { projectPlanId: { in: planIds } },
  });
  await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("getProjectsReport", () => {
  it("números do projeto saem do mesmo read-model da área Projetos", async () => {
    const r = await getProjectsReport(ctx(true), {
      ...PERIODO(),
      projectPlanId: beta.id,
    });
    expect(r.projects).toHaveLength(1);
    const row = r.projects[0];
    const summary = await getProjectOperationalSummary({
      projectPlanId: beta.id,
      tenantId: TENANT,
      space: SPACE,
    });
    expect(row.hours.baselineMinutes).toBe(
      summary!.card.hours.estimatedMinutes,
    );
    expect(row.hours.executedMinutes).toBe(
      Math.round(summary!.card.hours.executedSeconds / 60),
    );
    expect(row.hours.approvedAdditionalMinutes).toBe(0);
    expect(row.hours.authorizedMinutes).toBe(row.hours.baselineMinutes);
    expect(row.progress).toEqual({
      plannedTaskCount: 2,
      doneTaskCount: 1,
      progressPercent: 50,
    });
    expect(row.currentStageCode).toBe("BETA");
    expect(row.betaReserve).toMatchObject({
      reserveMinutes: 180,
      usedMinutes: 60,
      remainingMinutes: 120,
    });
  });

  it("chamados do período contam só correções — nunca o chamado de origem", async () => {
    const r = await getProjectsReport(ctx(true), {
      ...PERIODO(),
      projectPlanId: beta.id,
    });
    expect(r.projects[0].tickets).toEqual({
      linkedTotal: 2,
      inPeriod: 2,
      betaBugsInPeriod: 1,
      warrantyInPeriod: 0,
      improvementsInPeriod: 1,
    });
    // 45000 da melhoria; os 777700 do chamado de origem nunca entram.
    expect(r.projects[0].billableAmountInPeriodCents).toBe(45000);
  });

  it("colaborador não recebe valor faturável", async () => {
    const r = await getProjectsReport(ctx(false), {
      ...PERIODO(),
      projectPlanId: beta.id,
    });
    expect(r.financialVisible).toBe(false);
    expect(r.projects[0]).not.toHaveProperty("billableAmountInPeriodCents");
    expect(JSON.stringify(r)).not.toContain("45000");
  });

  it("filtro por colaborador: projetos com tarefa dele; totais por etapa e conclusão", async () => {
    const r = await getProjectsReport(ctx(false), {
      ...PERIODO(),
      userId: colaborador,
    });
    expect(r.projects.map((p) => p.id).sort()).toEqual(
      [beta.id, concluido.id].sort(),
    );
    expect(r.totals).toMatchObject({
      listed: 2,
      createdInPeriod: 2,
      completedInPeriod: 1,
      active: 1,
      inBeta: 1,
      completed: 1,
    });
    expect(r.byStage.find((s) => s.key === "BETA")?.count).toBe(1);
    expect(r.byStage.find((s) => s.key === "COMPLETED")?.count).toBe(1);
    expect(
      r.projects.find((p) => p.id === concluido.id)?.completedAt,
    ).toBeTruthy();
  });

  it("período em que o projeto ainda não existia: vazio", async () => {
    const r = await getProjectsReport(ctx(true), {
      from: "2018-01-01",
      to: "2018-12-31",
      projectPlanId: beta.id,
    });
    expect(r.projects).toEqual([]);
    expect(r.totals.listed).toBe(0);
  });

  it("isolamento: projeto pedido de outro espaço/tenant não aparece", async () => {
    const outroEspaco = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT,
        space: "marketing",
        origin: "MANUAL",
        name: "Projeto marketing",
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
      },
    });
    planIds.push(outroEspaco.id);
    const r = await getProjectsReport(ctx(true), {
      ...PERIODO(),
      projectPlanId: outroEspaco.id,
    });
    expect(r.projects).toEqual([]);

    const outroTenant = await getProjectsReport(
      { ...ctx(true), tenantId: `outro-${randomUUID()}` },
      { ...PERIODO(), projectPlanId: beta.id },
    );
    expect(outroTenant.projects).toEqual([]);
  });

  it("Executivo usa os mesmos números do relatório de Projetos", async () => {
    const filtros = { ...PERIODO(), userId: colaborador };
    const [exec, proj] = await Promise.all([
      getExecutiveReport(ctx(false), filtros),
      getProjectsReport(ctx(false), filtros),
    ]);
    expect(exec.projects).toEqual({
      active: proj.totals.active,
      inBeta: proj.totals.inBeta,
      inWarranty: proj.totals.inWarranty,
      createdInPeriod: proj.totals.createdInPeriod,
      completedInPeriod: proj.totals.completedInPeriod,
      byStage: proj.byStage,
    });
    expect(exec.tasks.created).toBe(2);
    expect(exec.tasks.done).toBe(1);
    expect(exec.tickets).not.toBeNull();
  });
});
