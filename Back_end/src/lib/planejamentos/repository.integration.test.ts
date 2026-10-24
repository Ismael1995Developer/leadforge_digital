/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Cobre o ciclo de vida operacional do ProjectPlan (MyFamily): IN_PROGRESS →
 * IN_REVIEW (automático, quando a última Task ativa é concluída) → APPROVED
 * (só ação explícita). A transição automática é exercitada via
 * `updateTask`/`moveTask` (lib/tarefas/repository.ts) — é lá que o gancho
 * vive, nunca chamado fora desse contexto.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- planejamentos/repository.integration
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
// Etapa 13B: IN_REVIEW / APPROVED disparam e-mail interno — mock evita smtp-guard.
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
// Mesma razão de repository.timer.integration.test.ts: evita o import
// dinâmico de `getCurrentTenantId` colidir sob chamadas concorrentes.
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import type { ProjectComplexity } from "@prisma/client";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpaceId, getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { ConflictError, NotFoundError } from "@backend/lib/api";
import { updateTask, moveTask } from "@backend/lib/tarefas/repository";
import { approveProjectPlan, requestMoreWorkOnProjectPlan } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";
const OTHER_SPACE: SpaceId = "marketing";

// `vi.restoreAllMocks()` no afterEach (abaixo) reseta a IMPLEMENTAÇÃO de
// QUALQUER mock — inclusive os criados dentro da fábrica de `vi.mock(...)`
// acima — de volta pra um `vi.fn()` vazio (retorna undefined). Sem
// reconfigurar aqui, a 2ª chamada em diante de `getCurrentTenantId()`
// devolveria `undefined`, e o Prisma trata `where: { tenantId: undefined }`
// como "sem filtro" (não como IS NULL) — o teste 9 (isolamento) pegou isso
// na prática: sem este reset, o filtro de tenant fica silenciosamente
// desativado depois do 1º teste do arquivo.
function resetContextMocks() {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
}

beforeEach(resetContextMocks);

const createdPlanIds: string[] = [];
const createdMeetingIds: string[] = [];
const createdTaskIds: string[] = [];

async function createMeeting(space: SpaceId = SPACE) {
  const meeting = await prisma.meeting.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Reunião lifecycle ${randomUUID()}`,
      status: "ENDED",
    },
  });
  createdMeetingIds.push(meeting.id);
  return meeting;
}

async function createPlan(
  meetingId: string,
  overrides: {
    space?: SpaceId;
    tenantId?: string;
    complexity?: ProjectComplexity;
    plannedEstimatedMinutes?: number;
  } = {},
) {
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: overrides.tenantId ?? TENANT_ID,
      space: overrides.space ?? SPACE,
      meetingId,
      name: `Plano lifecycle ${randomUUID()}`,
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-15T00:00:00.000Z"),
      complexity: overrides.complexity,
      plannedEstimatedMinutes: overrides.plannedEstimatedMinutes,
    },
  });
  createdPlanIds.push(plan.id);
  return plan;
}

async function createPlanTask(
  projectPlanId: string,
  overrides: { space?: SpaceId; tenantId?: string; status?: string } = {},
) {
  const task = await prisma.task.create({
    data: {
      tenantId: overrides.tenantId ?? TENANT_ID,
      space: overrides.space ?? SPACE,
      title: `Tarefa lifecycle ${randomUUID()}`,
      projectPlanId,
      status: (overrides.status ?? "TODO") as never,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.taskActiveSession.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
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

describe("Ciclo de vida do ProjectPlan — MyFamily (IN_PROGRESS → IN_REVIEW → APPROVED)", () => {
  it("1. plano recém-criado com 1 tarefa pendente permanece IN_PROGRESS mesmo depois de editar a tarefa", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task = await createPlanTask(plan.id);

    await updateTask(task.id, { title: "Editando sem concluir" }, SPACE);

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_PROGRESS");
    expect(fresh.reviewedAt).toBeNull();
  });

  it("2. concluir a ÚLTIMA Task ativa do plano avança automaticamente para IN_REVIEW", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task1 = await createPlanTask(plan.id);
    const task2 = await createPlanTask(plan.id);

    // Conclui a 1ª — ainda sobra 1 pendente, plano continua IN_PROGRESS.
    await updateTask(task1.id, { status: "DONE" }, SPACE);
    let fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_PROGRESS");

    // Conclui a ÚLTIMA — dispara a transição automática.
    await updateTask(task2.id, { status: "DONE" }, SPACE);
    fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_REVIEW");
    expect(fresh.reviewedAt).not.toBeNull();
  });

  it("2b. mesma transição automática via moveTask (drag pro Kanban)", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task = await createPlanTask(plan.id);

    await moveTask(task.id, "DONE", 0);

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_REVIEW");
  });

  it("2c. CANCELAR a última tarefa pendente não é 'concluir' — plano permanece IN_PROGRESS (o pedido é explícito: dispara só quando a última é CONCLUÍDA)", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task1 = await createPlanTask(plan.id);
    const task2 = await createPlanTask(plan.id);

    await updateTask(task1.id, { status: "DONE" }, SPACE);
    // CANCELLED não é doneStatus (space.board.doneStatuses = ["DONE"]) —
    // resolveCompletedAt não carimba completedAt pra esta transição, então
    // o gancho de avanço (só roda dentro de `if (completedAt)`) nem
    // executa. Mesmo com pending chegando a 0 depois deste cancelamento, a
    // checagem nunca é refeita — o plano fica como estava até a PRÓXIMA
    // transição que de fato carimbe completedAt.
    const cancelled = await updateTask(
      task2.id,
      { status: "CANCELLED" },
      SPACE,
    );
    expect(cancelled.completedAt).toBeNull();

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_PROGRESS");
  });

  it("3. duas Tasks do MESMO plano concluídas CONCORRENTEMENTE → só 1 transição pra IN_REVIEW", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task1 = await createPlanTask(plan.id);
    const task2 = await createPlanTask(plan.id);

    const results = await Promise.allSettled([
      updateTask(task1.id, { status: "DONE" }, SPACE),
      updateTask(task2.id, { status: "DONE" }, SPACE),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_REVIEW");
    // reviewedAt é setado exatamente 1 vez, nunca sobrescrito por uma 2ª
    // transição (a função só age quando status === IN_PROGRESS).
    expect(fresh.reviewedAt).not.toBeNull();
  });

  it("4. aprovar (a partir de IN_REVIEW) → APPROVED, completedAt carimbado", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task = await createPlanTask(plan.id);
    await updateTask(task.id, { status: "DONE" }, SPACE);

    const approved = await approveProjectPlan(plan.id, "user-1");

    expect(approved.status).toBe("APPROVED");
    expect(approved.completedAt).not.toBeNull();
  });

  it("4a. plano criado COM complexity/plannedEstimatedMinutes percorre o mesmo ciclo IN_PROGRESS → IN_REVIEW → APPROVED sem regressão, e os dois campos nunca são tocados pelo lifecycle", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id, {
      complexity: "MEDIUM",
      plannedEstimatedMinutes: 1440, // 24h
    });
    const task = await createPlanTask(plan.id);

    await updateTask(task.id, { status: "DONE" }, SPACE);
    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_REVIEW");
    expect(fresh.complexity).toBe("MEDIUM");
    expect(fresh.plannedEstimatedMinutes).toBe(1440);

    const approved = await approveProjectPlan(plan.id, "user-1");
    expect(approved.status).toBe("APPROVED");
    expect(approved.complexity).toBe("MEDIUM");
    expect(approved.plannedEstimatedMinutes).toBe(1440);
  });

  it("4b. aprovar direto de IN_PROGRESS (sem passar por revisão) é rejeitado", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    await createPlanTask(plan.id); // pendente — plano continua IN_PROGRESS

    await expect(approveProjectPlan(plan.id)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("aprovação repetida (2x) → 2ª chamada rejeitada, idempotente", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task = await createPlanTask(plan.id);
    await updateTask(task.id, { status: "DONE" }, SPACE);

    await approveProjectPlan(plan.id);
    await expect(approveProjectPlan(plan.id)).rejects.toBeInstanceOf(
      ConflictError,
    );

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("APPROVED"); // não regrediu nem duplicou nada
  });

  it("5. 'Faltou algo' (a partir de IN_REVIEW) → volta para IN_PROGRESS", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task = await createPlanTask(plan.id);
    await updateTask(task.id, { status: "DONE" }, SPACE);

    const reopened = await requestMoreWorkOnProjectPlan(plan.id);

    expect(reopened.status).toBe("IN_PROGRESS");
  });

  it("reprovação repetida ('Faltou algo' 2x) → 2ª chamada rejeitada", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task = await createPlanTask(plan.id);
    await updateTask(task.id, { status: "DONE" }, SPACE);

    await requestMoreWorkOnProjectPlan(plan.id);
    await expect(requestMoreWorkOnProjectPlan(plan.id)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("6. depois de 'Faltou algo', uma NOVA Task do plano pode ser criada e volta a valer como pendência", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task = await createPlanTask(plan.id);
    await updateTask(task.id, { status: "DONE" }, SPACE);
    await requestMoreWorkOnProjectPlan(plan.id);

    const newTask = await createPlanTask(plan.id); // "criar nova Task"
    let fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_PROGRESS"); // task nova pendente — não revisa sozinho

    await updateTask(newTask.id, { status: "DONE" }, SPACE);
    fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_REVIEW"); // ciclo se repete normalmente
  });

  it("7. Tasks concluídas ANTIGAS continuam bloqueadas mesmo depois do plano voltar para IN_PROGRESS", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const oldTask = await createPlanTask(plan.id);
    await updateTask(oldTask.id, { status: "DONE" }, SPACE);
    await requestMoreWorkOnProjectPlan(plan.id); // "Faltou algo"

    // A Task antiga já concluída NÃO reabre — regra própria dela
    // (updateTask/moveTask, inalterada por este PR), independente do plano
    // ter voltado a IN_PROGRESS.
    await expect(
      updateTask(oldTask.id, { title: "Tentando editar a antiga" }, SPACE),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(moveTask(oldTask.id, "TODO", 0)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("8. plano APROVADO fica somente leitura: nem aprovar nem 'faltou algo' funcionam mais", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task = await createPlanTask(plan.id);
    await updateTask(task.id, { status: "DONE" }, SPACE);
    await approveProjectPlan(plan.id);

    await expect(approveProjectPlan(plan.id)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(requestMoreWorkOnProjectPlan(plan.id)).rejects.toBeInstanceOf(
      ConflictError,
    );

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("APPROVED"); // nenhuma das duas tentativas mexeu
  });

  it("8b. concluir uma NOVA Task de um plano já APROVADO não regride o status (defesa em profundidade — hoje não há via de escrita real pra isso)", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const task = await createPlanTask(plan.id);
    await updateTask(task.id, { status: "DONE" }, SPACE);
    await approveProjectPlan(plan.id);

    // Task extra inserida direto (simula o único jeito hoje de uma Task
    // apontar pra este plano — não há API pública pra "vincular a um plano
    // existente"): maybeAdvanceProjectPlanToReview só age se status ===
    // IN_PROGRESS, então mesmo concluindo esta task nova o plano continua
    // APPROVED, nunca regride pra IN_REVIEW.
    const extraTask = await createPlanTask(plan.id);
    await updateTask(extraTask.id, { status: "DONE" }, SPACE);

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("APPROVED");
  });

  it("9. isolamento tenant/Space — plano de outro tenant ou outro Space nunca é encontrado pra aprovar/reabrir", async () => {
    const meetingOtherTenant = await createMeeting();
    const planOtherTenant = await createPlan(meetingOtherTenant.id, {
      tenantId: "outro-tenant",
    });
    await expect(approveProjectPlan(planOtherTenant.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    const meetingOtherSpace = await createMeeting(OTHER_SPACE);
    const planOtherSpace = await createPlan(meetingOtherSpace.id, {
      space: OTHER_SPACE,
    });
    await expect(approveProjectPlan(planOtherSpace.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
