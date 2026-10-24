/**
 * Cancelamento, reativação e exclusão de projeto contra Postgres real.
 *
 * O que só aparece com banco: as tarefas abertas canceladas na mesma
 * transação (e só elas), o cronômetro aberto fechado depois do commit, a
 * trilha com o motivo, as travas de avanço/retorno e o projeto excluído
 * sumindo da listagem.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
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
import * as spacesServer from "@backend/lib/spaces/server";
import { ConflictError } from "@backend/lib/api";
import {
  cancelProjectPlan,
  completeProjectPlanStage,
  createProjectPlan,
  deleteCancelledProjectPlan,
  reactivateProjectPlan,
  revertProjectPlanStage,
} from "./repository";
import {
  getProjectWorkspaceDetail,
  listProjectWorkspace,
} from "./workspace-repository";
import { PROJECT_CANCELLED_MESSAGE } from "./stage-flow";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
const ORDEM = [
  "BACKLOG",
  "PLANNING",
  "DEVELOPMENT",
  "QA",
  "BETA",
  "WARRANTY",
  "CLOSING",
] as const;

vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);

const planIds: string[] = [];
const userIds: string[] = [];

async function novoProjeto() {
  const plan = await createProjectPlan(
    {
      name: `Cancelar ${randomUUID().slice(0, 8)}`,
      startDate: new Date("2026-09-01T00:00:00.000Z"),
      endDate: new Date("2026-10-01T00:00:00.000Z"),
    },
    "MANUAL",
  );
  planIds.push(plan.id);
  return plan;
}

async function avancarAte(planId: string, code: (typeof ORDEM)[number]) {
  for (const c of ORDEM) {
    await completeProjectPlanStage(planId, c);
    if (c === code) return;
  }
}

async function tarefa(
  planId: string,
  data: { status: "TODO" | "DONE" | "IN_PROGRESS"; ticketId?: string },
) {
  return prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa ${randomUUID().slice(0, 6)}`,
      projectPlanId: planId,
      status: data.status,
      ticketId: data.ticketId ?? null,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(async () => {
  const ids = planIds.splice(0);
  if (ids.length) {
    const tasks = await prisma.task.findMany({
      where: { projectPlanId: { in: ids } },
      select: { id: true },
    });
    const taskIds = tasks.map((t) => t.id);
    await prisma.taskActiveSession.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
    await prisma.projectPlanStageTransition.deleteMany({
      where: { projectPlanId: { in: ids } },
    });
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: ids } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: ids } } });
  }
  const us = userIds.splice(0);
  if (us.length) await prisma.user.deleteMany({ where: { id: { in: us } } });
});

describe("cancelProjectPlan", () => {
  it("cancela as tarefas planejadas abertas e grava o motivo na trilha", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "PLANNING"); // DEVELOPMENT atual
    const aberta = await tarefa(plan.id, { status: "TODO" });
    const andamento = await tarefa(plan.id, { status: "IN_PROGRESS" });
    const feita = await tarefa(plan.id, { status: "DONE" });
    const deChamado = await tarefa(plan.id, {
      status: "TODO",
      ticketId: `ticket-${randomUUID()}`,
    });

    const r = await cancelProjectPlan(
      plan.id,
      "  Cliente desistiu  ",
      undefined,
    );
    expect(r.cancelledTaskCount).toBe(2);

    const status = async (id: string) =>
      (await prisma.task.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(aberta.id)).toBe("CANCELLED");
    expect(await status(andamento.id)).toBe("CANCELLED");
    expect(await status(feita.id)).toBe("DONE");
    // Tarefa de chamado segue o chamado, não o projeto.
    expect(await status(deChamado.id)).toBe("TODO");

    const saved = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(saved.cancelledAt).not.toBeNull();
    expect(saved.cancelReason).toBe("Cliente desistiu");

    const trilha = await prisma.projectPlanStageTransition.findFirstOrThrow({
      where: { projectPlanId: plan.id, kind: "CANCEL" },
    });
    expect(trilha).toMatchObject({
      fromCode: "DEVELOPMENT",
      toCode: null,
      reason: "Cliente desistiu",
    });
    // Etapas ficam como estavam: a reativação volta ao mesmo ponto.
    const dev = await prisma.projectPlanStage.findFirstOrThrow({
      where: { projectPlanId: plan.id, code: "DEVELOPMENT" },
    });
    expect(dev.status).toBe("IN_PROGRESS");
  });

  it("fecha o cronômetro aberto de uma tarefa cancelada", async () => {
    const plan = await novoProjeto();
    const t = await tarefa(plan.id, { status: "IN_PROGRESS" });
    const user = await prisma.user.create({
      data: {
        email: `cancel-${randomUUID()}@example.com`,
        password: "hash-de-teste-nao-real",
        name: "Agente de teste",
        role: "colaborador",
        kind: "AI",
        spaces: [SPACE],
        active: true,
      },
    });
    userIds.push(user.id);
    await prisma.taskActiveSession.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: t.id,
        userId: user.id,
        executor: "AI",
        startedAt: new Date(Date.now() - 10 * 60_000),
      },
    });

    await cancelProjectPlan(plan.id, "Escopo encerrado");

    expect(
      await prisma.taskActiveSession.count({ where: { taskId: t.id } }),
    ).toBe(0);
    expect(
      await prisma.taskTimeEntry.count({ where: { taskId: t.id } }),
    ).toBeGreaterThan(0);
  });

  it("exige motivo e recusa cancelar de novo ou cancelar projeto concluído", async () => {
    const plan = await novoProjeto();
    await expect(cancelProjectPlan(plan.id, " a ")).rejects.toThrow(/motivo/i);

    await cancelProjectPlan(plan.id, "Motivo válido");
    await expect(cancelProjectPlan(plan.id, "De novo")).rejects.toThrow(
      /já está cancelado/,
    );

    const concluido = await novoProjeto();
    await avancarAte(concluido.id, "CLOSING");
    await expect(
      cancelProjectPlan(concluido.id, "Tarde demais"),
    ).rejects.toThrow(/concluído/);
  });

  it("projeto cancelado não avança nem volta etapa", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "BACKLOG"); // PLANNING atual
    await cancelProjectPlan(plan.id, "Pausado pelo cliente");

    await expect(completeProjectPlanStage(plan.id, "PLANNING")).rejects.toThrow(
      PROJECT_CANCELLED_MESSAGE,
    );
    await expect(
      revertProjectPlanStage(plan.id, "PLANNING", "voltar"),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("some das abas de etapa e aparece só em Cancelados", async () => {
    const plan = await novoProjeto();
    await cancelProjectPlan(plan.id, "Cancelado em teste");

    const todos = await listProjectWorkspace("ALL");
    expect(todos.projects.some((p) => p.id === plan.id)).toBe(false);
    const cancelados = await listProjectWorkspace("CANCELLED");
    const card = cancelados.projects.find((p) => p.id === plan.id);
    expect(card?.overallStatus).toBe("CANCELLED");
    expect(card?.cancellation?.reason).toBe("Cancelado em teste");
    expect(card?.stageGate).toBeNull();
  });
});

describe("reactivateProjectPlan", () => {
  it("volta à mesma etapa, grava a trilha e não reabre as tarefas", async () => {
    const plan = await novoProjeto();
    await avancarAte(plan.id, "PLANNING"); // DEVELOPMENT atual
    const t = await tarefa(plan.id, { status: "TODO" });
    await cancelProjectPlan(plan.id, "Pausa");

    await reactivateProjectPlan(plan.id);

    const saved = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(saved.cancelledAt).toBeNull();
    expect(saved.cancelReason).toBeNull();
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).status,
    ).toBe("CANCELLED");
    expect(
      await prisma.projectPlanStageTransition.findFirst({
        where: { projectPlanId: plan.id, kind: "REACTIVATE" },
      }),
    ).toMatchObject({ toCode: "DEVELOPMENT" });

    // Voltou a andar.
    await expect(
      completeProjectPlanStage(plan.id, "DEVELOPMENT"),
    ).resolves.toMatchObject({ completedCode: "DEVELOPMENT" });
  });

  it("recusa reativar projeto que não está cancelado", async () => {
    const plan = await novoProjeto();
    await expect(reactivateProjectPlan(plan.id)).rejects.toThrow(
      /Só um projeto cancelado/,
    );
  });
});

describe("deleteCancelledProjectPlan", () => {
  it("só exclui projeto cancelado, e por exclusão lógica", async () => {
    const plan = await novoProjeto();
    await expect(deleteCancelledProjectPlan(plan.id)).rejects.toThrow(
      /Cancele o projeto antes/,
    );

    await cancelProjectPlan(plan.id, "Projeto duplicado");
    await deleteCancelledProjectPlan(plan.id);

    const saved = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(saved.deletedAt).not.toBeNull();
    expect(await getProjectWorkspaceDetail(plan.id)).toBeNull();
    const cancelados = await listProjectWorkspace("CANCELLED");
    expect(cancelados.projects.some((p) => p.id === plan.id)).toBe(false);
  });
});
