/**
 * Rotas de etapa da Fase C2.2 (avançar com gate, voltar, inicializar legado,
 * classificar tarefa) contra Postgres real. Só a sessão é simulada.
 *
 * Como rodar localmente:
 *   npm run test -- voltar-etapa/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// Tenant próprio: não interfere nas contagens por espaço de outras suítes.
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("c22-stage-routes"),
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
import { createProjectPlan } from "@backend/lib/planejamentos/repository";
import { POST as voltar } from "./route";
import { POST as avancar } from "../avancar-etapa/route";
import { POST as inicializar } from "../inicializar-etapas/route";
import { PATCH as classificar } from "../tarefas/[taskId]/route";

const SPACE: SpaceId = "myfamily";
const TENANT = "c22-stage-routes";
const ADMIN = { id: "stage-routes-admin", role: "admin" };
const COLAB = {
  id: "stage-routes-colab",
  role: "colaborador",
  spaces: [SPACE],
};
const planIds: string[] = [];
const taskIds: string[] = [];

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

function espaco(id: SpaceId) {
  vi.mocked(getActiveSpaceId).mockResolvedValue(id);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(id));
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function post(
  handler: typeof voltar,
  id: string,
  path: string,
  body: unknown = {},
) {
  return handler(
    new NextRequest(`http://localhost/api/painel/planejamentos/${id}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    params(id),
  );
}

async function projeto(space: SpaceId = SPACE) {
  const plan = await createProjectPlan(
    {
      name: `Rotas etapa ${randomUUID()}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
    },
    "MANUAL",
    undefined,
    space,
  );
  planIds.push(plan.id);
  return plan;
}

beforeEach(() => {
  espaco(SPACE);
  sessao(ADMIN);
});

afterEach(async () => {
  const t = taskIds.splice(0);
  if (t.length) await prisma.task.deleteMany({ where: { id: { in: t } } });
  const p = planIds.splice(0);
  if (p.length) {
    await prisma.projectPlanStageTransition.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: p } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: p } } });
  }
});

describe("POST avancar-etapa (gate)", () => {
  it("409 estruturado com o que falta; colaborador 403", async () => {
    const plan = await projeto();
    const backlog = await prisma.projectPlanStage.findFirstOrThrow({
      where: { projectPlanId: plan.id, code: "BACKLOG" },
    });
    const t = await prisma.task.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: "Validar API",
        projectPlanId: plan.id,
        projectPlanStageId: backlog.id,
        requiredForStageCompletion: true,
      },
    });
    taskIds.push(t.id);

    const res = await post(avancar, plan.id, "avancar-etapa", {
      stageCode: "BACKLOG",
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "Não é possível avançar: falta 1 tarefa obrigatória desta etapa.",
      code: "REQUIRED_TASKS_PENDING",
      remainingRequiredTasks: { count: 1, titles: ["Validar API"] },
    });

    sessao(COLAB);
    expect(
      (await post(avancar, plan.id, "avancar-etapa", { stageCode: "BACKLOG" }))
        .status,
    ).toBe(403);
  });
});

describe("POST voltar-etapa", () => {
  it("admin volta com justificativa; vazio/extra 400; colaborador 403", async () => {
    const plan = await projeto();
    sessao(ADMIN);
    await post(avancar, plan.id, "avancar-etapa", { stageCode: "BACKLOG" });

    expect(
      (
        await post(voltar, plan.id, "voltar-etapa", {
          stageCode: "PLANNING",
          reason: "   ",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(voltar, plan.id, "voltar-etapa", {
          stageCode: "PLANNING",
          reason: "motivo válido",
          fromCode: "QA",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(voltar, plan.id, "voltar-etapa", {
          stageCode: "NAO_EXISTE",
          reason: "motivo válido",
        })
      ).status,
    ).toBe(400);

    sessao(COLAB);
    expect(
      (
        await post(voltar, plan.id, "voltar-etapa", {
          stageCode: "PLANNING",
          reason: "motivo válido",
        })
      ).status,
    ).toBe(403);

    sessao(ADMIN);
    const ok = await post(voltar, plan.id, "voltar-etapa", {
      stageCode: "PLANNING",
      reason: "revisão do escopo",
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      reopenedCode: "BACKLOG",
      resetCode: "PLANNING",
    });
    const row = await prisma.projectPlanStageTransition.findFirstOrThrow({
      where: { projectPlanId: plan.id, kind: "BACKWARD" },
    });
    expect(row).toMatchObject({
      actorId: ADMIN.id,
      reason: "revisão do escopo",
    });
  });

  it("projeto de outro espaço: 404", async () => {
    const outro = await projeto("marketing");
    expect(
      (
        await post(voltar, outro.id, "voltar-etapa", {
          stageCode: "BACKLOG",
          reason: "motivo válido",
        })
      ).status,
    ).toBe(404);
  });
});

describe("POST inicializar-etapas e PATCH tarefas/:taskId", () => {
  it("colaborador 403; admin inicializa legado; classificação estrita", async () => {
    const legado = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        name: `Legado rota ${randomUUID()}`,
        startDate: new Date("2026-09-01T00:00:00.000Z"),
        endDate: new Date("2026-10-01T00:00:00.000Z"),
      },
    });
    planIds.push(legado.id);
    const t = await prisma.task.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: "Tarefa antiga",
        projectPlanId: legado.id,
      },
    });
    taskIds.push(t.id);

    sessao(COLAB);
    expect(
      (await post(inicializar, legado.id, "inicializar-etapas")).status,
    ).toBe(403);

    sessao(ADMIN);
    const init = await post(inicializar, legado.id, "inicializar-etapas");
    expect(init.status).toBe(200);
    expect(
      (await post(inicializar, legado.id, "inicializar-etapas")).status,
    ).toBe(409);

    const dev = await prisma.projectPlanStage.findFirstOrThrow({
      where: { projectPlanId: legado.id, code: "DEVELOPMENT" },
    });
    const patch = (body: unknown) =>
      classificar(
        new NextRequest(
          `http://localhost/api/painel/planejamentos/${legado.id}/tarefas/${t.id}`,
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
        ),
        { params: Promise.resolve({ id: legado.id, taskId: t.id }) },
      );

    expect((await patch({})).status).toBe(400);
    expect(
      (await patch({ projectPlanStageId: dev.id, projectPlanId: "outro" }))
        .status,
    ).toBe(400);
    sessao(COLAB);
    expect((await patch({ projectPlanStageId: dev.id })).status).toBe(403);
    sessao(ADMIN);
    const ok = await patch({
      projectPlanStageId: dev.id,
      requiredForStageCompletion: true,
    });
    expect(ok.status).toBe(200);
    expect((await ok.json()).task).toEqual({
      projectPlanStageId: dev.id,
      requiredForStageCompletion: true,
      // Rodada 3: a classificação devolve também o veredito (reset ao
      // trocar de etapa) — DEVELOPMENT nunca tem veredito.
      stageOutcome: null,
    });
  });
});
