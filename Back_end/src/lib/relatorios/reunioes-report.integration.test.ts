/**
 * Relatório de Reuniões (Fase C3) contra Postgres real (TEST_DATABASE_URL):
 * o que as reuniões originaram só conta com vínculo gravado.
 *
 * Como rodar localmente:
 *   npm run test -- relatorios/reunioes-report.integration
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import type { ReportContext } from "./context";
import { getReunioesReport } from "./reunioes-report";

const TENANT = "leadforge";
const SPACE = "myfamily";
const ctx: ReportContext = {
  tenantId: TENANT,
  space: getSpace(SPACE),
  viewerId: "reunioes-report-viewer",
  isAdmin: false,
  now: new Date("2018-06-30T12:00:00.000Z"),
};

const meetingIds: string[] = [];
const taskIds: string[] = [];
const planIds: string[] = [];
const userIds: string[] = [];
let responsavel: string;
let projeto: string;

async function reuniao(data: {
  startedAt: string;
  space?: string;
  projectPlanId?: string;
  durationSeconds?: number;
}) {
  const m = await prisma.meeting.create({
    data: {
      tenantId: TENANT,
      space: data.space ?? SPACE,
      title: `Reunião ${randomUUID()}`,
      status: "ENDED",
      startedAt: new Date(data.startedAt),
      durationSeconds: data.durationSeconds ?? 1800,
      createdById: responsavel,
      projectPlanId: data.projectPlanId ?? null,
    },
  });
  meetingIds.push(m.id);
  return m;
}

async function tarefaDaReuniao(meetingId: string, status: "TODO" | "DONE") {
  const t = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `Ação ${randomUUID()}`,
      meetingId,
      status,
    },
  });
  taskIds.push(t.id);
}

beforeAll(async () => {
  const user = await prisma.user.create({
    data: {
      email: `reunioes-report-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Condutor",
      role: "colaborador",
      spaces: [SPACE],
    },
  });
  userIds.push(user.id);
  responsavel = user.id;

  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      origin: "MANUAL",
      name: `Projeto reuniões ${randomUUID()}`,
      startDate: new Date("2018-01-01T00:00:00.000Z"),
      endDate: new Date("2018-12-31T00:00:00.000Z"),
    },
  });
  planIds.push(plan.id);
  projeto = plan.id;

  const m1 = await reuniao({
    startedAt: "2018-06-04T13:00:00.000Z",
    projectPlanId: plan.id,
    durationSeconds: 3600,
  });
  await tarefaDaReuniao(m1.id, "TODO");
  await tarefaDaReuniao(m1.id, "DONE");

  const m2 = await reuniao({ startedAt: "2018-06-20T13:00:00.000Z" });
  await tarefaDaReuniao(m2.id, "TODO");
  // Projeto criado a partir da reunião 2 (origem legada por meetingId).
  const originado = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      meetingId: m2.id,
      name: `Originado ${randomUUID()}`,
      startDate: new Date("2018-06-21T00:00:00.000Z"),
      endDate: new Date("2018-07-21T00:00:00.000Z"),
    },
  });
  planIds.push(originado.id);

  // Fora do escopo: outro espaço e fora do período.
  const outra = await reuniao({
    startedAt: "2018-06-10T13:00:00.000Z",
    space: "marketing",
  });
  await tarefaDaReuniao(outra.id, "TODO");
  await reuniao({ startedAt: "2018-07-01T13:00:00.000Z" });
});

afterAll(async () => {
  await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

const JUNHO = {
  from: "2018-06-01",
  to: "2018-06-30",
  page: 1,
  pageSize: 20,
};

describe("getReunioesReport — Fase C3", () => {
  it("tarefas e projetos originados só pelo vínculo gravado; sem outro espaço", async () => {
    const r = await getReunioesReport(
      { ...JUNHO, responsavelId: responsavel },
      ctx,
    );
    expect(r.totalMeetings).toBe(2);
    expect(r.totalDurationSeconds).toBe(3600 + 1800);
    expect(r.tasksGenerated).toBe(3);
    expect(r.tasksGeneratedPending).toBe(2);
    expect(r.relatedProjects).toBe(1);
    expect(r.originatedProjects).toBe(1);
    expect(r.byProject.find((p) => p.key === projeto)?.count).toBe(1);
    expect(r.byProject.find((p) => p.key === null)?.count).toBe(1);
  });

  it("evolução por dia com duração somada no banco", async () => {
    const r = await getReunioesReport(
      { ...JUNHO, responsavelId: responsavel },
      ctx,
    );
    expect(r.evolution).toHaveLength(30);
    expect(r.evolution.find((p) => p.key === "2018-06-04")).toMatchObject({
      count: 1,
      durationSeconds: 3600,
    });
  });

  it("filtro por projeto: só reuniões vinculadas a ele", async () => {
    const r = await getReunioesReport(
      { ...JUNHO, responsavelId: responsavel, projectPlanId: projeto },
      ctx,
    );
    expect(r.totalMeetings).toBe(1);
    expect(r.tasksGenerated).toBe(2);
    expect(r.originatedProjects).toBe(0);
  });
});
