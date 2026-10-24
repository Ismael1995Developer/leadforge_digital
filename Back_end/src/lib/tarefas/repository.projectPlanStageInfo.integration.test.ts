/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `repository.timer.integration.test.ts`.
 *
 * Cobre `attachProjectPlanStageInfo` (Rodada 2 — Tasks orientadas às etapas
 * do Projeto): `getTask`/`getBoard` passam a resolver `projectPlanStageCode`/
 * `projectPlanStageLabel` em lote a partir de `Task.projectPlanStageId`, sem
 * nenhuma coluna nova no banco — é enriquecimento de leitura, igual a
 * `ticketCode`/`dealTitle`/`contactName` já feitos aqui.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.projectPlanStageInfo.integration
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

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpaceId, getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getTask, getBoard } from "./repository";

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

async function createMeeting(space: SpaceId = SPACE) {
  const meeting = await prisma.meeting.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Reunião stage-info ${randomUUID()}`,
      status: "ENDED",
    },
  });
  createdMeetingIds.push(meeting.id);
  return meeting;
}

async function createPlanWithStage(
  space: SpaceId = SPACE,
  stageLabel = "Testes internos / QA",
) {
  const meeting = await createMeeting(space);
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT_ID,
      space,
      meetingId: meeting.id,
      name: `Plano stage-info ${randomUUID()}`,
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-15T00:00:00.000Z"),
    },
  });
  createdPlanIds.push(plan.id);
  const stage = await prisma.projectPlanStage.create({
    data: {
      tenantId: TENANT_ID,
      space,
      projectPlanId: plan.id,
      code: "QA",
      label: stageLabel,
      position: 3,
    },
  });
  return { plan, stage };
}

async function createTask(overrides: {
  space?: SpaceId;
  projectPlanId?: string;
  projectPlanStageId?: string | null;
}) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: overrides.space ?? SPACE,
      title: `Tarefa stage-info ${randomUUID()}`,
      // TODO, não o default BACKLOG do Prisma: getBoard só lista status que
      // são coluna do board do Space — BACKLOG não é coluna de MyFamily nem
      // de marketing, e a Task sairia silenciosamente fora do board.
      status: "TODO",
      projectPlanId: overrides.projectPlanId,
      projectPlanStageId: overrides.projectPlanStageId,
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
    // Cascade apaga as ProjectPlanStage junto (onDelete: Cascade no schema).
    await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  }
  const meetingIds = createdMeetingIds.splice(0);
  if (meetingIds.length) {
    await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
  }
  vi.restoreAllMocks();
  resetContextMocks();
});

describe("attachProjectPlanStageInfo — via getTask", () => {
  it("Task com projectPlanStageId resolve code (QA) e o label ATUAL da etapa", async () => {
    const { stage } = await createPlanWithStage(SPACE, "Testes internos / QA");
    const task = await createTask({
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
    });

    const dto = await getTask(task.id);

    expect(dto?.projectPlanStageCode).toBe("QA");
    expect(dto?.projectPlanStageLabel).toBe("Testes internos / QA");
  });

  it("label editado no projeto (não o do template) é o que volta — nunca o code decide o texto exibido", async () => {
    const { stage } = await createPlanWithStage(SPACE, "Homologação com o Zé");
    const task = await createTask({
      projectPlanId: stage.projectPlanId,
      projectPlanStageId: stage.id,
    });

    const dto = await getTask(task.id);

    expect(dto?.projectPlanStageCode).toBe("QA"); // decide comportamento
    expect(dto?.projectPlanStageLabel).toBe("Homologação com o Zé"); // só exibição
  });

  it("Task de projeto SEM etapa classificada: code e label ficam null (nunca herdam de outra Task do mesmo plano)", async () => {
    const { plan } = await createPlanWithStage(SPACE);
    const task = await createTask({
      projectPlanId: plan.id,
      projectPlanStageId: null,
    });

    const dto = await getTask(task.id);

    expect(dto?.projectPlanId).toBe(plan.id);
    expect(dto?.projectPlanStageCode).toBeNull();
    expect(dto?.projectPlanStageLabel).toBeNull();
  });

  it("Task avulsa (sem projectPlanId nem stageId): code e label ficam null", async () => {
    const task = await createTask({});

    const dto = await getTask(task.id);

    expect(dto?.projectPlanId).toBeNull();
    expect(dto?.projectPlanStageCode).toBeNull();
    expect(dto?.projectPlanStageLabel).toBeNull();
  });

  it("isolamento por tenant/space: stageId de OUTRO space não vaza code/label (defesa em profundidade)", async () => {
    // Cenário defensivo: um projectPlanStageId que, por alguma inconsistência
    // de dado, aponta pra uma etapa de outro space. attachProjectPlanStageInfo
    // filtra por tenant+space (mesmo padrão de attachDealTitles/attachTicketCodes)
    // — a etapa "de fora" nunca deveria ser encontrada, e o campo cai em null
    // em vez de vazar o code/label de um projeto que a Task nem pertence.
    const { stage: otherSpaceStage } = await createPlanWithStage(
      "marketing",
      "Etapa de outro space",
    );
    const task = await createTask({
      space: SPACE,
      projectPlanId: otherSpaceStage.projectPlanId,
      projectPlanStageId: otherSpaceStage.id,
    });

    const dto = await getTask(task.id);

    expect(dto?.projectPlanStageCode).toBeNull();
    expect(dto?.projectPlanStageLabel).toBeNull();
  });
});

describe("attachProjectPlanStageInfo — via getBoard (batch, sem N+1)", () => {
  it("resolve em lote para várias Tasks de etapas diferentes no mesmo board", async () => {
    const { stage: qaStage } = await createPlanWithStage(SPACE, "QA real");
    const taskA = await createTask({
      projectPlanId: qaStage.projectPlanId,
      projectPlanStageId: qaStage.id,
    });
    const taskB = await createTask({
      projectPlanId: qaStage.projectPlanId,
      projectPlanStageId: null,
    });

    const board = await getBoard();
    const all = Object.values(board).flat();
    const dtoA = all.find((t) => t.id === taskA.id);
    const dtoB = all.find((t) => t.id === taskB.id);

    expect(dtoA?.projectPlanStageCode).toBe("QA");
    expect(dtoA?.projectPlanStageLabel).toBe("QA real");
    expect(dtoB?.projectPlanStageCode).toBeNull();
  });
});
