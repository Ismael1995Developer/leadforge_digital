/**
 * Teste de INTEGRAÇÃO somente contra Postgres dedicado leadforge_test.
 *
 * Cobre `Task.stageOutcome` (Rodada 3, §13 "STAGE OUTCOME" itens 9-20):
 * subconjunto aceito por etapa (QA vs. Beta), independência de `status`
 * (DONE + REJECTED é válido; concluir nunca vira aprovação automática) e o
 * reset ao reclassificar a Task pra outra etapa (§8).
 *
 * Como rodar localmente:
 *   Configure TEST_DATABASE_URL para leadforge_test antes de executar.
 *   Migrations: DATABASE_URL deve apontar explicitamente para leadforge_test.
 *   npm run test -- repository.stageOutcome.integration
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
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpaceId, getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { BadRequestError } from "@backend/lib/api";
import { createTask, updateTask } from "./repository";
import { classifyProjectTask } from "@backend/lib/planejamentos/repository";
import type { ProjectPlanStageCode } from "@prisma/client";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";

function resetContextMocks() {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
}
beforeEach(resetContextMocks);

const createdTaskIds: string[] = [];
const createdPlanIds: string[] = [];
const createdMeetingIds: string[] = [];

async function createMeeting() {
  const meeting = await prisma.meeting.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Reunião stage-outcome ${randomUUID()}`,
      status: "ENDED",
    },
  });
  createdMeetingIds.push(meeting.id);
  return meeting;
}

/** Plano com UMA etapa (o `code` pedido) já pronta pra vincular Task. */
async function createPlanWithStage(code: ProjectPlanStageCode) {
  const meeting = await createMeeting();
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      meetingId: meeting.id,
      name: `Plano stage-outcome ${randomUUID()}`,
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-15T00:00:00.000Z"),
    },
  });
  createdPlanIds.push(plan.id);
  const stage = await prisma.projectPlanStage.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      projectPlanId: plan.id,
      code,
      label: code,
      position: 0,
    },
  });
  return { plan, stage };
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
  resetContextMocks();
});

describe("Task.stageOutcome — QA aceita PENDING/APPROVED/REJECTED", () => {
  it("9. PENDING é aceito", async () => {
    const { stage } = await createPlanWithStage("QA");
    const t = await createTask({
      title: "QA pendente",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "PENDING",
    });
    createdTaskIds.push(t.id);
    expect(t.stageOutcome).toBe("PENDING");
  });

  it("10. APPROVED é aceito", async () => {
    const { stage } = await createPlanWithStage("QA");
    const t = await createTask({
      title: "QA aprovado",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "APPROVED",
    });
    createdTaskIds.push(t.id);
    expect(t.stageOutcome).toBe("APPROVED");
  });

  it("11. REJECTED é aceito", async () => {
    const { stage } = await createPlanWithStage("QA");
    const t = await createTask({
      title: "QA reprovado",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "REJECTED",
    });
    createdTaskIds.push(t.id);
    expect(t.stageOutcome).toBe("REJECTED");
  });

  it("12. QA recusa CHANGES_REQUESTED", async () => {
    const { stage } = await createPlanWithStage("QA");
    await expect(
      createTask({
        title: "QA com valor de Beta",
        projectPlanId: stage.projectPlanId,
        projectPlanStageId: stage.id,
        stageOutcome: "CHANGES_REQUESTED",
      }),
    ).rejects.toThrow(BadRequestError);
  });
});

describe("Task.stageOutcome — BETA aceita PENDING/APPROVED/CHANGES_REQUESTED", () => {
  it("13. PENDING é aceito", async () => {
    const { stage } = await createPlanWithStage("BETA");
    const t = await createTask({
      title: "Beta pendente",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "PENDING",
    });
    createdTaskIds.push(t.id);
    expect(t.stageOutcome).toBe("PENDING");
  });

  it("14. APPROVED é aceito", async () => {
    const { stage } = await createPlanWithStage("BETA");
    const t = await createTask({
      title: "Beta aprovado",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "APPROVED",
    });
    createdTaskIds.push(t.id);
    expect(t.stageOutcome).toBe("APPROVED");
  });

  it("15. CHANGES_REQUESTED é aceito", async () => {
    const { stage } = await createPlanWithStage("BETA");
    const t = await createTask({
      title: "Beta com ajustes",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "CHANGES_REQUESTED",
    });
    createdTaskIds.push(t.id);
    expect(t.stageOutcome).toBe("CHANGES_REQUESTED");
  });

  it("16. BETA recusa REJECTED", async () => {
    const { stage } = await createPlanWithStage("BETA");
    await expect(
      createTask({
        title: "Beta com valor de QA",
        projectPlanId: stage.projectPlanId,
        projectPlanStageId: stage.id,
        stageOutcome: "REJECTED",
      }),
    ).rejects.toThrow(BadRequestError);
  });
});

describe("Task.stageOutcome — outras etapas nunca aceitam, backend é a autoridade", () => {
  it("17. DEVELOPMENT recusa qualquer stageOutcome (não só a UI que filtra)", async () => {
    const { stage } = await createPlanWithStage("DEVELOPMENT");
    await expect(
      createTask({
        title: "Dev com veredito indevido",
        projectPlanId: stage.projectPlanId,
        projectPlanStageId: stage.id,
        stageOutcome: "PENDING",
      }),
    ).rejects.toThrow(BadRequestError);
  });

  it("Task avulsa (sem projeto/etapa) recusa qualquer stageOutcome", async () => {
    await expect(
      createTask({
        title: "Avulsa com veredito indevido",
        stageOutcome: "PENDING",
      }),
    ).rejects.toThrow(BadRequestError);
  });
});

describe("Task.stageOutcome — independente de status (§7)", () => {
  it("18. DONE + REJECTED é um estado válido e persistido", async () => {
    const { stage } = await createPlanWithStage("QA");
    const t = await createTask({
      title: "QA concluída e reprovada",
      status: "DONE",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "REJECTED",
    });
    createdTaskIds.push(t.id);
    expect(t.status).toBe("DONE");
    expect(t.stageOutcome).toBe("REJECTED");
  });

  it("19. concluir a Task (status→DONE) NUNCA vira aprovação automática", async () => {
    const { stage } = await createPlanWithStage("QA");
    const t = await createTask({
      title: "QA em andamento",
      status: "TODO",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "PENDING",
    });
    createdTaskIds.push(t.id);

    // Conclusão sem stageOutcome no payload (ex.: arrastar o card, API).
    const updated = await updateTask(t.id, { status: "DONE" });

    expect(updated.status).toBe("DONE");
    expect(updated.stageOutcome).toBe("PENDING"); // continua PENDING, não virou APPROVED
  });

  it("atualizar só o stageOutcome (sem tocar status) preserva o status atual", async () => {
    const { stage } = await createPlanWithStage("QA");
    const t = await createTask({
      title: "QA em andamento",
      status: "IN_PROGRESS",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "PENDING",
    });
    createdTaskIds.push(t.id);

    const updated = await updateTask(t.id, { stageOutcome: "APPROVED" });

    expect(updated.stageOutcome).toBe("APPROVED");
    expect(updated.status).toBe("IN_PROGRESS"); // status não mudou
  });

  it("updateTask recusa stageOutcome incompatível com a etapa atual da Task", async () => {
    const { stage } = await createPlanWithStage("QA");
    const t = await createTask({
      title: "QA",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "PENDING",
    });
    createdTaskIds.push(t.id);

    await expect(
      updateTask(t.id, { stageOutcome: "CHANGES_REQUESTED" }),
    ).rejects.toThrow(BadRequestError);
  });
});

describe("Task.stageOutcome — reset ao mudar de etapa (§8)", () => {
  it("20. reclassificar de QA (APPROVED) pra BETA zera o veredito — nunca carrega 'QA aprovado' pro Beta", async () => {
    const { plan, stage: qaStage } = await createPlanWithStage("QA");
    const betaStage = await prisma.projectPlanStage.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        projectPlanId: plan.id,
        code: "BETA",
        label: "BETA",
        position: 1,
      },
    });
    const t = await createTask({
      title: "Task que vai de QA pra Beta",
      projectPlanId: plan.id,
      projectPlanStageId: qaStage.id,
      stageOutcome: "APPROVED",
    });
    createdTaskIds.push(t.id);

    const result = await classifyProjectTask({
      projectPlanId: plan.id,
      taskId: t.id,
      projectPlanStageId: betaStage.id,
    });

    expect(result.projectPlanStageId).toBe(betaStage.id);
    expect(result.stageOutcome).toBeNull();

    const reread = await prisma.task.findUniqueOrThrow({
      where: { id: t.id },
      select: { stageOutcome: true, projectPlanStageId: true },
    });
    expect(reread.projectPlanStageId).toBe(betaStage.id);
    expect(reread.stageOutcome).toBeNull();
  });

  it("reclassificar mantendo a MESMA etapa (só requiredForStageCompletion) preserva o veredito", async () => {
    const { stage } = await createPlanWithStage("QA");
    const t = await createTask({
      title: "Task só muda obrigatoriedade",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "APPROVED",
    });
    createdTaskIds.push(t.id);

    const result = await classifyProjectTask({
      projectPlanId: stage.projectPlanId,
      taskId: t.id,
      projectPlanStageId: stage.id, // mesma etapa
      requiredForStageCompletion: true,
    });

    expect(result.stageOutcome).toBe("APPROVED"); // preservado
  });

  it("remover a etapa (voltar pra 'sem etapa') também zera o veredito", async () => {
    const { stage } = await createPlanWithStage("QA");
    const t = await createTask({
      title: "Task que perde a etapa",
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
      stageOutcome: "REJECTED",
    });
    createdTaskIds.push(t.id);

    const result = await classifyProjectTask({
      projectPlanId: stage.projectPlanId,
      taskId: t.id,
      projectPlanStageId: null,
    });

    expect(result.projectPlanStageId).toBeNull();
    expect(result.stageOutcome).toBeNull();
  });
});
