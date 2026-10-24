/**
 * Vínculo de reunião EXISTENTE ao projeto (MyFamily C2), contra Postgres
 * real. Só a sessão é simulada; guard, service e banco são os de verdade.
 *
 * Como rodar localmente:
 *   npm run test -- reunioes/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { createProjectPlan } from "@backend/lib/planejamentos/repository";
import { GET as detailGET } from "../route";
import { GET, POST } from "./route";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";
const ADMIN = { id: "reunioes-route-admin", role: "admin" };
const COLABORADOR = {
  id: "reunioes-route-colab",
  role: "colaborador",
  spaces: [SPACE],
};

const planIds: string[] = [];
const meetingIds: string[] = [];

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function vincular(planId: string, body: unknown) {
  return POST(
    new NextRequest(
      `http://localhost/api/painel/planejamentos/${planId}/reunioes`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    ),
    params(planId),
  );
}

async function candidatas(planId: string) {
  const res = await GET(
    new NextRequest(
      `http://localhost/api/painel/planejamentos/${planId}/reunioes`,
    ),
    params(planId),
  );
  return { res, meetings: res.ok ? (await res.json()).meetings : null };
}

async function projeto(space: SpaceId = SPACE) {
  const plan = await createProjectPlan(
    {
      name: `Projeto reuniões ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
      planningMinutes: 120,
    },
    "MANUAL",
    undefined,
    space,
  );
  planIds.push(plan.id);
  return plan;
}

async function reuniao(
  opts: {
    space?: SpaceId;
    tenantId?: string;
    status?: "ENDED" | "CANCELLED" | "IN_PROGRESS";
    projectPlanId?: string;
  } = {},
) {
  const m = await prisma.meeting.create({
    data: {
      tenantId: opts.tenantId ?? TENANT_ID,
      space: opts.space ?? SPACE,
      title: `Reunião ${randomUUID()}`,
      status: opts.status ?? "ENDED",
      startedAt: new Date("2026-09-10T13:00:00.000Z"),
      endedAt: new Date("2026-09-10T14:00:00.000Z"),
      durationSeconds: 3600,
      projectPlanId: opts.projectPlanId ?? null,
    },
    select: { id: true },
  });
  meetingIds.push(m.id);
  return m;
}

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  sessao(ADMIN);
});

afterEach(async () => {
  const m = meetingIds.splice(0);
  if (m.length) await prisma.meeting.deleteMany({ where: { id: { in: m } } });
  const p = planIds.splice(0);
  if (p.length) {
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
});

describe("reuniões do projeto", () => {
  it("colaborador do espaço não vincula nem lista candidatas (403), e nada muda", async () => {
    const plan = await projeto();
    const m = await reuniao();
    sessao(COLABORADOR);

    expect((await vincular(plan.id, { meetingId: m.id })).status).toBe(403);
    expect((await candidatas(plan.id)).res.status).toBe(403);
    const row = await prisma.meeting.findUniqueOrThrow({ where: { id: m.id } });
    expect(row.projectPlanId).toBeNull();
  });

  it("colaborador continua vendo as reuniões no detalhe do projeto", async () => {
    const plan = await projeto();
    const m = await reuniao({ projectPlanId: plan.id });
    sessao(COLABORADOR);

    const res = await detailGET(
      new NextRequest(`http://localhost/api/painel/planejamentos/${plan.id}`),
      params(plan.id),
    );
    expect(res.status).toBe(200);
    const { detail } = await res.json();
    expect(detail.meetings.map((x: { id: string }) => x.id)).toContain(m.id);
  });

  it("sem sessão: 401", async () => {
    sessao(null);
    const plan = await projeto();
    const m = await reuniao();
    expect((await vincular(plan.id, { meetingId: m.id })).status).toBe(401);
  });

  it("vincula reunião existente e ela aparece no detalhe do projeto", async () => {
    const plan = await projeto();
    const m = await reuniao();

    const res = await vincular(plan.id, { meetingId: m.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ alreadyLinked: false });

    const detail = await detailGET(
      new NextRequest(`http://localhost/api/painel/planejamentos/${plan.id}`),
      params(plan.id),
    );
    const { detail: d } = await detail.json();
    expect(d.meetings.map((x: { id: string }) => x.id)).toContain(m.id);
  });

  it("repetir o vínculo no mesmo projeto é idempotente", async () => {
    const plan = await projeto();
    const m = await reuniao();
    await vincular(plan.id, { meetingId: m.id });
    const res = await vincular(plan.id, { meetingId: m.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ alreadyLinked: true });
  });

  it("reunião de OUTRO projeto é recusada — nunca trocada em silêncio", async () => {
    const dono = await projeto();
    const outro = await projeto();
    const m = await reuniao({ projectPlanId: dono.id });

    expect((await vincular(outro.id, { meetingId: m.id })).status).toBe(409);
    const row = await prisma.meeting.findUniqueOrThrow({ where: { id: m.id } });
    expect(row.projectPlanId).toBe(dono.id);
  });

  it("reunião cancelada: 409", async () => {
    const plan = await projeto();
    const m = await reuniao({ status: "CANCELLED" });
    expect((await vincular(plan.id, { meetingId: m.id })).status).toBe(409);
  });

  it("isolamento: reunião de outro espaço ou tenant, e projeto de outro espaço, são 404", async () => {
    const plan = await projeto();
    const deOutroEspaco = await reuniao({ space: "marketing" });
    const deOutroTenant = await reuniao({ tenantId: "tenant-isolado-c2" });
    const planoAlheio = await projeto("marketing");
    const minha = await reuniao();

    expect(
      (await vincular(plan.id, { meetingId: deOutroEspaco.id })).status,
    ).toBe(404);
    expect(
      (await vincular(plan.id, { meetingId: deOutroTenant.id })).status,
    ).toBe(404);
    expect(
      (await vincular(planoAlheio.id, { meetingId: minha.id })).status,
    ).toBe(404);
    const row = await prisma.meeting.findUniqueOrThrow({
      where: { id: deOutroEspaco.id },
    });
    expect(row.projectPlanId).toBeNull();
  });

  it("corpo com campos extras é recusado (400)", async () => {
    const plan = await projeto();
    const m = await reuniao();
    expect(
      (await vincular(plan.id, { meetingId: m.id, projectPlanId: "outro" }))
        .status,
    ).toBe(400);
  });

  it("candidatas: só reuniões do espaço, sem projeto e não canceladas", async () => {
    const plan = await projeto();
    const livre = await reuniao();
    const vinculada = await reuniao({ projectPlanId: plan.id });
    const cancelada = await reuniao({ status: "CANCELLED" });
    const outroEspaco = await reuniao({ space: "marketing" });

    const { res, meetings } = await candidatas(plan.id);
    expect(res.status).toBe(200);
    const ids = meetings.map((m: { id: string }) => m.id);
    expect(ids).toContain(livre.id);
    expect(ids).not.toContain(vinculada.id);
    expect(ids).not.toContain(cancelada.id);
    expect(ids).not.toContain(outroEspaco.id);
  });
});
