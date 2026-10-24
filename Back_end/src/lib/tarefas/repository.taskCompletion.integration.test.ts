/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `repository.timer.integration.test.ts`.
 *
 * Cobre a "Integridade da Execução de Task" do Space MyFamily: salvar não
 * pode encerrar o cronômetro, concluir tem que fechar a sessão ativa
 * atomicamente (sem duplicar TaskTimeEntry), e uma Task concluída vira
 * somente-leitura — tudo decidido em `updateTask`/`moveTask`
 * (`lib/tarefas/repository.ts`), nunca no frontend.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.taskCompletion.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn(),
    getActiveSpace: vi.fn(),
  };
});
// Mesma razão de repository.timer.integration.test.ts: evita o import
// dinâmico de `getCurrentTenantId` colidir sob chamadas concorrentes.
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpaceId, getActiveSpace } from "@backend/lib/spaces/server";
import { ConflictError } from "@backend/lib/api";
import type { TaskStatus } from "./types";
import {
  updateTask,
  moveTask,
  getTask,
  startTimerSession,
  softDeleteTask,
} from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";
const OTHER_SPACE: SpaceId = "marketing";

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
});

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const createdTaskIds: string[] = [];
const createdUserIds: string[] = [];

async function createTestUser() {
  const user = await prisma.user.create({
    data: {
      email: `task-completion-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador Integridade",
      role: "colaborador",
      spaces: [SPACE, OTHER_SPACE],
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createTestTask(
  space: SpaceId = SPACE,
  status: TaskStatus = "TODO",
) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Tarefa integridade ${randomUUID()}`,
      status,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  const userIds = createdUserIds.splice(0);
  if (taskIds.length) {
    await prisma.taskActiveSession.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (userIds.length) {
    for (const id of userIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
  }
  vi.restoreAllMocks();
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
});

describe("Integridade da execução de Task — MyFamily (Salvar != Parar cronômetro != Concluir)", () => {
  it("A. cronômetro ativo → editar só o título via updateTask → sessão continua ativa, sem TaskTimeEntry criada", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);

    const updated = await updateTask(
      task.id,
      { title: "Título editado" },
      SPACE,
    );

    expect(updated.title).toBe("Título editado");
    const session = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(session).not.toBeNull();
    const entries = await prisma.taskTimeEntry.count({
      where: { taskId: task.id },
    });
    expect(entries).toBe(0);
  });

  it("B. cronômetro ativo → concluir via updateTask → sessão fecha, tempo persiste em TaskTimeEntry, completedAt existe", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    await sleep(1100); // garante >= 1s decorrido (closeActiveSessionTx não cria TaskTimeEntry pra sessão de 0s)

    const updated = await updateTask(task.id, { status: "DONE" }, SPACE);

    expect(updated.status).toBe("DONE");
    expect(updated.completedAt).not.toBeNull();
    const session = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(session).toBeNull();
    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0].origin).toBe("TIMER");
    expect(entries[0].performedById).toBe(user.id);
  });

  it("C. moveTask para DONE com cronômetro ativo → fecha a sessão, mesma consolidação de B", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    await sleep(1100);

    await moveTask(task.id, "DONE", 0);

    const final = await getTask(task.id, SPACE);
    expect(final?.status).toBe("DONE");
    expect(final?.completedAt).not.toBeNull();
    const session = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(session).toBeNull();
    const entries = await prisma.taskTimeEntry.count({
      where: { taskId: task.id },
    });
    expect(entries).toBe(1);
  });

  it("D. concluir SEM cronômetro ativo → funciona normalmente, nenhuma TaskTimeEntry inventada", async () => {
    const task = await createTestTask();

    const updated = await updateTask(task.id, { status: "DONE" }, SPACE);

    expect(updated.status).toBe("DONE");
    expect(updated.completedAt).not.toBeNull();
    const entries = await prisma.taskTimeEntry.count({
      where: { taskId: task.id },
    });
    expect(entries).toBe(0);
  });

  it("E. concluir duas vezes em sequência → 2ª chamada rejeitada (ConflictError), tempo não duplica", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    await sleep(1100);

    await updateTask(task.id, { status: "DONE" }, SPACE);
    await expect(
      updateTask(task.id, { status: "DONE" }, SPACE),
    ).rejects.toBeInstanceOf(ConflictError);

    const entries = await prisma.taskTimeEntry.count({
      where: { taskId: task.id },
    });
    expect(entries).toBe(1); // nunca 2 — a 2ª chamada nem chega a valorar nada
  });

  it("E2. duas concorrentes concluindo a MESMA task → só uma vence, a outra é rejeitada, exatamente 1 TaskTimeEntry (equivalente a duplo clique/retry de rede)", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    await sleep(1100);

    const results = await Promise.allSettled([
      updateTask(task.id, { status: "DONE" }, SPACE),
      updateTask(task.id, { status: "DONE" }, SPACE),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (rejected[0].status === "rejected") {
      expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    }

    const entries = await prisma.taskTimeEntry.count({
      where: { taskId: task.id },
    });
    expect(entries).toBe(1);
    const session = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(session).toBeNull();
  });

  it("F. Task concluída → update normal (edição de campo) é rejeitado, dado não muda", async () => {
    const task = await createTestTask();
    await updateTask(task.id, { status: "DONE" }, SPACE);

    await expect(
      updateTask(
        task.id,
        { title: "Tentando editar depois de concluída" },
        SPACE,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const untouched = await getTask(task.id, SPACE);
    expect(untouched?.title).not.toBe("Tentando editar depois de concluída");
  });

  it("F2. Task concluída → tentativa de REABRIR (moveTask de volta pro início) é rejeitada", async () => {
    const task = await createTestTask();
    await updateTask(task.id, { status: "DONE" }, SPACE);

    await expect(moveTask(task.id, "TODO", 0)).rejects.toBeInstanceOf(
      ConflictError,
    );

    const stillDone = await getTask(task.id, SPACE);
    expect(stillDone?.status).toBe("DONE");
  });

  it("F3. Task concluída → reordenar (drag) DENTRO da própria coluna DONE também é rejeitado", async () => {
    const task = await createTestTask();
    await updateTask(task.id, { status: "DONE" }, SPACE);

    await expect(moveTask(task.id, "DONE", 0)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("G. Task concluída → continua disponível para LEITURA normal (getTask não é bloqueado)", async () => {
    const task = await createTestTask();
    await updateTask(task.id, { status: "DONE" }, SPACE);

    const read = await getTask(task.id, SPACE);
    expect(read).not.toBeNull();
    expect(read?.status).toBe("DONE");
    expect(read?.completedAt).not.toBeNull();
  });

  it("H. Task concluída → exclusão (softDeleteTask) é rejeitada, tarefa permanece intacta e legível", async () => {
    const task = await createTestTask();
    await updateTask(task.id, { status: "DONE" }, SPACE);

    await expect(softDeleteTask(task.id)).rejects.toBeInstanceOf(ConflictError);

    const stillThere = await getTask(task.id, SPACE);
    expect(stillThere).not.toBeNull();
    expect(stillThere?.deletedAt).toBeNull();
    expect(stillThere?.status).toBe("DONE");
  });

  it("H2. Task ABERTA (não concluída) → exclusão continua funcionando normalmente no MyFamily", async () => {
    const task = await createTestTask(); // status TODO — nunca concluída

    await softDeleteTask(task.id);

    const deleted = await getTask(task.id, SPACE);
    expect(deleted).toBeNull(); // getTask filtra deletedAt: null
  });

  it("Regressão — outro Space (marketing) preserva o comportamento anterior: editar/reabrir/excluir uma tarefa concluída continua permitido", async () => {
    vi.mocked(getActiveSpaceId).mockResolvedValue(OTHER_SPACE);
    vi.mocked(getActiveSpace).mockResolvedValue(getSpace(OTHER_SPACE));
    const task = await createTestTask(OTHER_SPACE, "BACKLOG");

    const concluded = await updateTask(
      task.id,
      { status: "DONE" },
      OTHER_SPACE,
    );
    expect(concluded.status).toBe("DONE");
    expect(concluded.completedAt).not.toBeNull();

    // Nem o bloqueio de edição, nem a rejeição de reabertura se aplicam fora
    // do MyFamily — mesma regra documentada em resolveCompletedAt (reabrir
    // limpa completedAt "de propósito").
    const edited = await updateTask(
      task.id,
      { title: "Editado depois de concluída (marketing)" },
      OTHER_SPACE,
    );
    expect(edited.title).toBe("Editado depois de concluída (marketing)");

    const reopened = await updateTask(
      task.id,
      { status: "BACKLOG" },
      OTHER_SPACE,
    );
    expect(reopened.status).toBe("BACKLOG");
    expect(reopened.completedAt).toBeNull();

    // Exclusão de tarefa concluída também continua permitida fora do
    // MyFamily — task separada pra não interferir no fluxo acima (delete
    // tira do getTask por causa do filtro deletedAt: null).
    const otherTask = await createTestTask(OTHER_SPACE, "BACKLOG");
    await updateTask(otherTask.id, { status: "DONE" }, OTHER_SPACE);
    await softDeleteTask(otherTask.id);
    const afterDelete = await getTask(otherTask.id, OTHER_SPACE);
    expect(afterDelete).toBeNull();
  });
});
