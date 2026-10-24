/**
 * Liberação do projeto no portal público de chamados (admin), contra Postgres
 * real. Só a sessão é simulada.
 *
 * Como rodar localmente:
 *   npm run test -- portal/route.integration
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

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  completeProjectPlanStage,
  createProjectPlan,
} from "@backend/lib/planejamentos/repository";
import { GET as detailGET } from "../route";
import { PATCH } from "./route";

const SPACE: SpaceId = "myfamily";
const ADMIN = { id: "portal-route-admin", role: "admin" };
const COLABORADOR = {
  id: "portal-route-colab",
  role: "colaborador",
  spaces: [SPACE],
};
const planIds: string[] = [];

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function alternar(id: string, body: unknown) {
  return PATCH(
    new NextRequest(`http://localhost/api/painel/planejamentos/${id}/portal`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    params(id),
  );
}

async function projeto(space: SpaceId = SPACE) {
  const plan = await createProjectPlan(
    {
      name: `Portal admin ${randomUUID()}`,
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

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  sessao(ADMIN);
});

afterEach(async () => {
  const p = planIds.splice(0);
  if (p.length) {
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
});

describe("PATCH /planejamentos/:id/portal", () => {
  it("admin libera: gera referência opaca estável e o detalhe reflete", async () => {
    const plan = await projeto();

    const res = await alternar(plan.id, { visible: true });
    expect(res.status).toBe(200);
    // Em BACKLOG: liberado, mas ainda não aparece no portal.
    expect((await res.json()).portal).toEqual({
      visible: true,
      acceptsCorrectionNow: false,
    });
    const liberado = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(liberado.ticketPortalVisible).toBe(true);
    expect(liberado.ticketPortalRef).toBeTruthy();
    expect(liberado.ticketPortalRef).not.toBe(plan.id);

    // Ocultar e liberar de novo mantém a mesma referência.
    await alternar(plan.id, { visible: false });
    await alternar(plan.id, { visible: true });
    const denovo = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(denovo.ticketPortalRef).toBe(liberado.ticketPortalRef);

    const detail = await detailGET(
      new NextRequest(`http://localhost/api/painel/planejamentos/${plan.id}`),
      params(plan.id),
    );
    expect((await detail.json()).detail.ticketPortal).toEqual({
      visible: true,
      acceptsCorrectionNow: false,
    });
  });

  it("em Beta, liberado aparece no portal (acceptsCorrectionNow)", async () => {
    const plan = await projeto();
    for (const c of ["BACKLOG", "PLANNING", "DEVELOPMENT", "QA"] as const) {
      await completeProjectPlanStage(plan.id, c);
    }
    const res = await alternar(plan.id, { visible: true });
    expect((await res.json()).portal).toEqual({
      visible: true,
      acceptsCorrectionNow: true,
    });
  });

  it("colaborador não libera (403) e nada muda", async () => {
    const plan = await projeto();
    sessao(COLABORADOR);
    expect((await alternar(plan.id, { visible: true })).status).toBe(403);
    const row = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(row.ticketPortalVisible).toBe(false);
    expect(row.ticketPortalRef).toBeNull();
  });

  it("projeto de outro espaço: 404", async () => {
    const outro = await projeto("marketing");
    expect((await alternar(outro.id, { visible: true })).status).toBe(404);
  });

  it("corpo inválido ou com campos extras: 400", async () => {
    const plan = await projeto();
    expect((await alternar(plan.id, { visible: "sim" })).status).toBe(400);
    expect(
      (await alternar(plan.id, { visible: true, ticketPortalRef: "x" })).status,
    ).toBe(400);
  });
});
