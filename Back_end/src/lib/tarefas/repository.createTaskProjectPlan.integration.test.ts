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
 * Achados do review automático do PR #230 (corrigidos aqui):
 * P1 — a validação do status do ProjectPlan e o INSERT da Task vinculada
 *      não eram atômicos sob o mesmo advisory lock do lifecycle, abrindo uma
 *      corrida entre `createTask` e a conclusão da última Task pendente do
 *      mesmo plano. Corrigido: `resolveProjectPlanLink` agora roda dentro da
 *      transação de `createTask`, sob `acquireProjectPlanLock` (o MESMO lock
 *      de `maybeAdvanceProjectPlanToReview`, nenhuma chave paralela).
 * P2 — uma Task criada já em status "done" (ex.: usuário escolhe a coluna
 *      concluída no próprio formulário de criação) nunca disparava a
 *      transição automática pra IN_REVIEW, porque esse gancho só rodava em
 *      updateTask/moveTask. Corrigido: createTask chama
 *      `maybeAdvanceProjectPlanToReview` também, quando a Task nasce já
 *      concluída e vinculada a um plano.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.createTaskProjectPlan.integration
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
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpaceId, getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { ConflictError, BadRequestError } from "@backend/lib/api";
import { createTask, updateTask, startTimerSession } from "./repository";
import {
  approveProjectPlan,
  requestMoreWorkOnProjectPlan,
} from "@backend/lib/planejamentos/repository";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
const createdUserIds: string[] = [];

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
  const userIds = createdUserIds.splice(0);
  if (userIds.length) {
    for (const id of userIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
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

describe("P1 — createTask(projectPlanId) sob corrida com a conclusão da última pendência (mesmo advisory lock do lifecycle)", () => {
  it("2. criação vence a corrida (commita primeiro) → plano permanece IN_PROGRESS, task nova conta como pendência", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const existing = await createPlanTask(plan.id);

    // "Vence a corrida" simulado deterministicamente: a criação COMPLETA
    // (commita) antes de a conclusão sequer começar — equivalente ao caso em
    // que createTask chega primeiro no advisory lock do plano.
    const created = await createTask(
      { title: "Chegou primeiro", projectPlanId: plan.id },
      "user-1",
      SPACE,
    );
    await updateTask(existing.id, { status: "DONE" }, SPACE);

    expect(created.status).not.toBe("DONE");
    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    // A task nova ainda está pendente — concluir a ANTIGA não zera o
    // pendingCount do plano, então ele não vira IN_REVIEW.
    expect(fresh.status).toBe("IN_PROGRESS");
  });

  it("3. conclusão vence a corrida (commita primeiro) → criação concorrente é rejeitada (ConflictError) — equivalente ao item '5' já coberto acima, reafirmado aqui pelo número do review", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const existing = await createPlanTask(plan.id);

    await updateTask(existing.id, { status: "DONE" }, SPACE); // única pendência → IN_REVIEW
    await expect(
      createTask(
        { title: "Chegou depois", projectPlanId: plan.id },
        "user-1",
        SPACE,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("1+4+9+10. corrida REAL (Promise.allSettled) entre createTask e a conclusão (com cronômetro ativo) da última pendência — nunca fica Task pendente anexada a um plano IN_REVIEW, TaskTimeEntry nunca duplica, sem deadlock", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    const existing = await createPlanTask(plan.id);
    const u = await prisma.user.create({
      data: {
        email: `race-${randomUUID()}@example.com`,
        password: "hash-de-teste-nao-real",
        name: "Colaboradora Corrida",
        role: "colaborador",
        spaces: [SPACE],
      },
    });
    createdUserIds.push(u.id);

    await startTimerSession(existing.id, u.id, "HUMAN", SPACE);
    await sleep(1100); // garante >=1s (closeActiveSessionTx não cria TaskTimeEntry pra sessão de 0s)

    const results = await Promise.allSettled([
      updateTask(existing.id, { status: "DONE" }, SPACE),
      createTask(
        { title: "Corrida real", projectPlanId: plan.id },
        "user-1",
        SPACE,
      ),
    ]);
    const [concludeResult, createResult] = results;

    // A conclusão da task existente nunca deveria falhar por causa desta
    // corrida — o lock do PLANO é interno à decisão de revisão, não bloqueia
    // a conclusão da Task em si.
    expect(concludeResult.status).toBe("fulfilled");

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    const pendingCount = await prisma.task.count({
      where: {
        projectPlanId: plan.id,
        deletedAt: null,
        status: { notIn: ["DONE", "CANCELLED"] },
      },
    });

    if (createResult.status === "fulfilled") {
      // createTask venceu a corrida — a task nova ficou PENDENTE, então o
      // plano não pode ter virado IN_REVIEW (ainda há trabalho aberto).
      expect(fresh.status).toBe("IN_PROGRESS");
      expect(pendingCount).toBe(1);
    } else {
      // A conclusão venceu — plano já tinha virado IN_REVIEW quando a
      // criação tentou o lock, então ela foi rejeitada (nunca aceita task
      // pendente num plano somente-leitura).
      expect(createResult.reason).toBeInstanceOf(ConflictError);
      expect(fresh.status).toBe("IN_REVIEW");
      expect(pendingCount).toBe(0);
    }
    // Invariante central do achado P1, verdadeira nos dois desfechos: nunca
    // uma Task pendente anexada a um plano IN_REVIEW.
    if (fresh.status === "IN_REVIEW") expect(pendingCount).toBe(0);

    // Nenhum TaskTimeEntry duplicado pela corrida (a sessão da task
    // existente só pode ter sido fechada exatamente 1 vez).
    const entries = await prisma.taskTimeEntry.count({
      where: { taskId: existing.id },
    });
    expect(entries).toBe(1);
  });
});

describe("P2 — Task criada já concluída dispara a mesma transição automática de updateTask/moveTask", () => {
  it("5. criar Task já DONE como ÚNICA pendência do plano → dispara IN_REVIEW na própria criação", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);

    const task = await createTask(
      { title: "Já nasce concluída", projectPlanId: plan.id, status: "DONE" },
      "user-1",
      SPACE,
    );
    expect(task.status).toBe("DONE");
    expect(task.completedAt).not.toBeNull();

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_REVIEW");
  });

  it("6. criar Task já DONE com OUTRAS pendentes no plano → plano continua IN_PROGRESS", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);
    await createPlanTask(plan.id); // outra pendência, TODO

    const task = await createTask(
      {
        title: "Nasce concluída, mas não é a única",
        projectPlanId: plan.id,
        status: "DONE",
      },
      "user-1",
      SPACE,
    );
    expect(task.status).toBe("DONE");

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_PROGRESS");
  });

  it("7. criar Task NORMAL (sem status especial) → comportamento preservado, plano não reage", async () => {
    const meeting = await createMeeting();
    const plan = await createPlan(meeting.id);

    const task = await createTask(
      { title: "Tarefa comum", projectPlanId: plan.id },
      "user-1",
      SPACE,
    );
    expect(task.status).not.toBe("DONE");
    expect(task.completedAt).toBeNull();

    const fresh = await prisma.projectPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(fresh.status).toBe("IN_PROGRESS");
  });
});
