/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `repository.timer.integration.test.ts`.
 *
 * Fecha a lacuna do ciclo de vida do ProjectPlan (MyFamily): criar uma Task
 * NOVA vinculada a um plano existente — `createTask` já aceitava
 * `projectPlanId` internamente (usado por `endMeeting`), mas sem nenhuma
 * validação; este arquivo cobre a validação adicionada
 * (`resolveProjectPlanLink` em `./repository.ts`) e o ciclo completo:
 * IN_REVIEW → "Faltou algo" → IN_PROGRESS → nova Task → concluir → IN_REVIEW
 * de novo → Aprovar → APPROVED.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.createTaskProjectPlan.integration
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
vi.mock("@/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@/lib/prisma";
import { getSpace, type SpaceId } from "@/lib/spaces/config";
import { getActiveSpaceId, getActiveSpace } from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { ConflictError, BadRequestError } from "@/lib/api";
import { createTask, updateTask } from "./repository";
import {
  approveProjectPlan,
  requestMoreWorkOnProjectPlan,
} from "@/lib/planejamentos/repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";
const OTHER_SPACE: SpaceId = "marketing";

// Mesma lição aprendida em planejamentos/repository.integration.test.ts:
// `vi.restoreAllMocks()` no afterEach reseta a implementação de QUALQUER
// mock (inclusive os de fábrica `vi.mock`) — sem reconfigurar aqui, a partir
// do 2º teste `getCurrentTenantId()`/`getActiveSpace()` voltariam a
// `undefined`, e o Prisma trata isso como "sem filtro" no `where`.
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
      title: `Reunião nova-task ${randomUUID()}`,
      status: "ENDED",
    },
  });
  createdMeetingIds.push(meeting.id);
  return meeting;
}

async function createPlan(
  meetingId: string,
  overrides: { space?: SpaceId; tenantId?: string; name?: string } = {},
) {
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: overrides.tenantId ?? TENANT_ID,
      space: overrides.space ?? SPACE,
      meetingId,
      name: overrides.name ?? `Plano nova-task ${randomUUID()}`,
      startDate: new Date("2026-06-01T00:00:00.000Z"),
      endDate: new Date("2026-06-15T00:00:00.000Z"),
    },
  });
  createdPlanIds.push(plan.id);
  return plan;
}

async function createPlanTask(projectPlanId: string) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa preexistente ${randomUUID()}`,
      projectPlanId,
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

describe("createTask + projectPlanId — completa o ciclo de revisão do ProjectPlan (MyFamily)", () => {
  it("1+2. cria Task em plano IN_PROGRESS; projectName é SEMPRE derivado de ProjectPlan.name (ignora o valor divergente enviado)", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id, { name: "Plano Reforma" });

    const task = await createTask(
      {
        title: "Nova tarefa do plano",
        projectPlanId: plan.id,
        // Divergente de propósito — deve ser IGNORADO, nunca a fonte de verdade.
        projectName: "Nome errado digitado no form",
      },
      "user-1",
      SPACE,
    );

    expect(task.projectPlanId).toBe(plan.id);
    expect(task.projectName).toBe("Plano Reforma");
    expect(task.tenantId).toBe(TENANT_ID);
    expect(task.space).toBe(SPACE);
  });

  it("3. plano de OUTRO tenant é rejeitado (BadRequestError) — nunca cria a Task", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id, { tenantId: "outro-tenant" });

    await expect(
      createTask(
        { title: "Não deveria criar", projectPlanId: plan.id },
        "user-1",
        SPACE,
      ),
    ).rejects.toBeInstanceOf(BadRequestError);

    const count = await prisma.task.count({
      where: { projectPlanId: plan.id },
    });
    expect(count).toBe(0);
  });

  it("4. plano de OUTRO Space é rejeitado (BadRequestError) — nunca cria a Task", async () => {
    const meeting = await createMeeting(OTHER_SPACE);
    const plan = await createPlan(meeting.id, { space: OTHER_SPACE });

    await expect(
      createTask(
        { title: "Não deveria criar", projectPlanId: plan.id },
        "user-1",
        SPACE,
      ),
    ).rejects.toBeInstanceOf(BadRequestError);

    const count = await prisma.task.count({
      where: { projectPlanId: plan.id },
    });
    expect(count).toBe(0);
  });

  it("5. plano IN_REVIEW rejeita nova Task (ConflictError)", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const existing = await createPlanTask(plan.id);
    await updateTask(existing.id, { status: "DONE" }, SPACE); // única pendente → IN_REVIEW

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_REVIEW");

    await expect(
      createTask(
        { title: "Tarde demais", projectPlanId: plan.id },
        "user-1",
        SPACE,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("6. plano APPROVED rejeita nova Task (ConflictError)", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const existing = await createPlanTask(plan.id);
    await updateTask(existing.id, { status: "DONE" }, SPACE);
    await approveProjectPlan(plan.id);

    await expect(
      createTask(
        { title: "Plano já fechado", projectPlanId: plan.id },
        "user-1",
        SPACE,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("7. 'Faltou algo' devolve o plano pra IN_PROGRESS e libera criar Task nova", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const existing = await createPlanTask(plan.id);
    await updateTask(existing.id, { status: "DONE" }, SPACE);
    await requestMoreWorkOnProjectPlan(plan.id);

    const task = await createTask(
      { title: "Trabalho adicional", projectPlanId: plan.id },
      "user-1",
      SPACE,
    );
    expect(task.projectPlanId).toBe(plan.id);

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_PROGRESS"); // a task nova pendente não revisa sozinha
  });

  it("8+9. ciclo completo: IN_REVIEW → Faltou algo → IN_PROGRESS → nova Task → concluir → IN_REVIEW de novo → Aprovar → APPROVED; tarefa antiga concluída permanece bloqueada o tempo todo", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const oldTask = await createPlanTask(plan.id);

    // Concluir a única pendência → IN_REVIEW automático.
    await updateTask(oldTask.id, { status: "DONE" }, SPACE);
    let fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_REVIEW");

    // "Faltou algo" → volta pra IN_PROGRESS.
    await requestMoreWorkOnProjectPlan(plan.id);
    fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_PROGRESS");

    // A tarefa ANTIGA já concluída continua bloqueada — plano voltar pra
    // IN_PROGRESS não reabre Task nenhuma (regra própria dela, inalterada).
    await expect(
      updateTask(oldTask.id, { title: "Tentando editar a antiga" }, SPACE),
    ).rejects.toBeInstanceOf(ConflictError);

    // Nova Task, executa e conclui — é a ÚNICA pendente agora (a antiga
    // já está DONE) → dispara IN_REVIEW de novo, automaticamente.
    const newTask = await createTask(
      { title: "Trabalho adicional do ciclo", projectPlanId: plan.id },
      "user-1",
      SPACE,
    );
    expect(newTask.projectPlanId).toBe(plan.id);
    expect(newTask.projectName).toBe(plan.name);

    await updateTask(newTask.id, { status: "DONE" }, SPACE);
    fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_REVIEW");

    // Aprovar → APPROVED, ciclo principal completo.
    const approved = await approveProjectPlan(plan.id);
    expect(approved.status).toBe("APPROVED");
    expect(approved.completedAt).not.toBeNull();

    // A tarefa antiga SEGUE bloqueada mesmo depois do plano aprovado.
    await expect(
      updateTask(oldTask.id, { status: "TODO" }, SPACE),
    ).rejects.toBeInstanceOf(ConflictError);
    // E o plano aprovado não aceita mais Task nova (somente leitura).
    await expect(
      createTask(
        { title: "Depois de aprovado", projectPlanId: plan.id },
        "user-1",
        SPACE,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
