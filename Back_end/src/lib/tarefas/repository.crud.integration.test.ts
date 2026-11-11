/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `./repository.timer.integration.test.ts`.
 *
 * Cobre a Fase 8.4 (Tarefa como unidade operacional): criação/atualização com
 * os campos novos (categoria, departamento, projeto), validação de Space no
 * backend (assignee/cliente), `startedAt`/`completedAt` derivados do Kanban,
 * cópia de configuração (não de execução) na recorrência, e isolamento por
 * Space.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.crud.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { createTask, updateTask, moveTask, getTask } from "./repository";
import type { TaskCreateInput, TaskUpdateInput } from "./validation";

// `createTask`/`updateTask`/`getTask` recebem `spaceOverride` explícito em
// todo teste abaixo (nunca dependem do espaço "ativo"), mas `moveTask` NÃO
// tem esse parâmetro — sempre usa `getActiveSpace()`/`getActiveSpaceId()`
// direto. `vi.spyOn` (em vez de `vi.mock` com factory) evita qualquer
// instabilidade de import dinâmico dentro do factory — devolve a config REAL
// de "marketing" (com `.board`, usada por resolveCompletedAt/resolveStartedAt).
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue("marketing");
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(
  getSpace("marketing"),
);

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const OTHER_SPACE: SpaceId = "solar";

const createdTaskIds: string[] = [];
const createdUserIds: string[] = [];
const createdClientIds: string[] = [];

async function createTestUser(spaces: SpaceId[]) {
  const user = await prisma.user.create({
    data: {
      email: `crud-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador de Teste (Fase 8.4)",
      role: "colaborador",
      spaces,
      // 017.3d: responsável/executor precisa ser do tenant (vínculo ativo),
      // como todo usuário real desde a I.2.
      tenantMemberships: {
        create: { tenantId: TENANT_ID, role: "member", active: true },
      },
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createTestClient(space: SpaceId) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space,
      companyName: `Cliente de teste ${randomUUID()}`,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

function minimalInput(
  overrides: Partial<TaskCreateInput> = {},
): TaskCreateInput {
  return { title: `Tarefa de teste ${randomUUID()}`, ...overrides };
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  const userIds = createdUserIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  // Ocorrências de recorrência criadas pelo repositório (fora do array
  // rastreado acima) — limpa qualquer sobra do mesmo lote de teste.
  for (const userId of userIds) {
    await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  }
  for (const clientId of clientIds) {
    await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
  }
  // Nunca vi.restoreAllMocks() aqui — desfaria os vi.spyOn de
  // getActiveSpace/getActiveSpaceId (aplicados 1x, fora do afterEach) que
  // moveTask precisa em TODO teste, não só no primeiro.
});

describe("1. criação com novos campos (Fase 8.4)", () => {
  it("persiste categoria, departamento, projeto e tempo previsto", async () => {
    const task = await createTask(
      minimalInput({
        category: "DESENVOLVIMENTO",
        departamento: "analista_sistemas",
        projectName: "Portal do Cliente",
        estimatedMinutes: 90,
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    expect(task.category).toBe("DESENVOLVIMENTO");
    expect(task.departamento).toBe("analista_sistemas");
    expect(task.projectName).toBe("Portal do Cliente");
    expect(task.estimatedMinutes).toBe(90);
    // tempo realizado nunca vem do form — sempre 0 numa tarefa nova.
    expect(task.trackedSeconds).toBe(0);
  });
});

describe("1b. tenantOverride explícito (correção pós-#294, item 3) — webhook/cron/aceite público sem sessão", () => {
  it("auth sem sessão + DEFAULT_TENANT_ID=leadforge + tenantOverride=tenant-B: Task criada com tenantId tenant-B, Client tenant-B aceito, zero Task em leadforge", async () => {
    const otherTenantClient = await prisma.client.create({
      data: {
        tenantId: "tenant-B",
        space: SPACE,
        companyName: `Cliente tenant-B ${randomUUID()}`,
      },
    });
    createdClientIds.push(otherTenantClient.id);

    // `getCurrentTenantId` está mockado pra sempre devolver "leadforge"
    // neste arquivo — se `createTask` ignorasse `tenantOverride`, a Task
    // cairia em "leadforge" e `assertClientInSpace` rejeitaria o Client
    // tenant-B (tenantId não bateria), lançando antes mesmo de chegar
    // no INSERT.
    const task = await createTask(
      minimalInput({ clientId: otherTenantClient.id }),
      undefined,
      SPACE,
      "tenant-B",
    );
    createdTaskIds.push(task.id);

    expect(task.tenantId).toBe("tenant-B");

    const rowInOtherTenant = await prisma.task.findUnique({
      where: { id: task.id },
    });
    expect(rowInOtherTenant?.tenantId).toBe("tenant-B");

    const tasksInLeadforge = await prisma.task.count({
      where: { id: task.id, tenantId: "leadforge" },
    });
    expect(tasksInLeadforge).toBe(0);
  });
});

describe("2. update com novos campos", () => {
  it("atualiza categoria/departamento/projeto de uma tarefa existente", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);

    const updated = await updateTask(
      task.id,
      {
        category: "SUPORTE",
        departamento: "atendimento",
        projectName: "Chamados Q3",
      } as TaskUpdateInput,
      SPACE,
    );

    expect(updated.category).toBe("SUPORTE");
    expect(updated.departamento).toBe("atendimento");
    expect(updated.projectName).toBe("Chamados Q3");
  });
});

describe("4. responsável fora do Space é bloqueado no backend", () => {
  it("createTask rejeita assigneeId de usuário sem acesso ao Space", async () => {
    const outsider = await createTestUser([OTHER_SPACE]); // não tem acesso a SPACE

    await expect(
      createTask(minimalInput({ assigneeId: outsider.id }), undefined, SPACE),
    ).rejects.toThrow(/espaço/i);

    const rows = await prisma.task.findMany({
      where: { tenantId: TENANT_ID, assigneeId: outsider.id },
    });
    expect(rows).toHaveLength(0); // nada foi criado
  });

  it("createTask aceita assigneeId de usuário COM acesso ao Space", async () => {
    const member = await createTestUser([SPACE]);
    const task = await createTask(
      minimalInput({ assigneeId: member.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.assigneeId).toBe(member.id);
  });

  it("updateTask rejeita trocar o responsável para alguém fora do Space", async () => {
    const outsider = await createTestUser([OTHER_SPACE]);
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);

    await expect(
      updateTask(
        task.id,
        { assigneeId: outsider.id } as TaskUpdateInput,
        SPACE,
      ),
    ).rejects.toThrow(/espaço/i);

    const unchanged = await getTask(task.id, SPACE);
    expect(unchanged?.assigneeId).toBeNull(); // não mudou
  });

  it("admin (spaces vazio por design) pode ser responsável em qualquer Space", async () => {
    const admin = await prisma.user.create({
      data: {
        email: `crud-admin-${randomUUID()}@example.com`,
        password: "hash-de-teste-nao-real",
        name: "Admin de Teste",
        role: "admin",
        spaces: [],
        tenantMemberships: {
          create: { tenantId: TENANT_ID, role: "member", active: true },
        },
      },
    });
    createdUserIds.push(admin.id);

    const task = await createTask(
      minimalInput({ assigneeId: admin.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.assigneeId).toBe(admin.id);
  });
});

describe("5. cliente cross-Space é bloqueado no backend", () => {
  it("createTask rejeita clientId de outro Space", async () => {
    const otherClient = await createTestClient(OTHER_SPACE);

    await expect(
      createTask(minimalInput({ clientId: otherClient.id }), undefined, SPACE),
    ).rejects.toThrow(/espaço/i);

    const rows = await prisma.task.findMany({
      where: { tenantId: TENANT_ID, clientId: otherClient.id },
    });
    expect(rows).toHaveLength(0);
  });

  it("createTask aceita clientId do MESMO Space", async () => {
    const client = await createTestClient(SPACE);
    const task = await createTask(
      minimalInput({ clientId: client.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.clientId).toBe(client.id);
  });

  it("updateTask rejeita trocar o cliente para um de outro Space", async () => {
    const otherClient = await createTestClient(OTHER_SPACE);
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);

    await expect(
      updateTask(
        task.id,
        { clientId: otherClient.id } as TaskUpdateInput,
        SPACE,
      ),
    ).rejects.toThrow(/espaço/i);
  });
});

describe("7. startedAt — 1ª vez que sai do status inicial, nunca sobrescrito depois", () => {
  it("criar já num status ativo carimba startedAt imediatamente", async () => {
    const task = await createTask(
      minimalInput({ status: "IN_PROGRESS" }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.startedAt).not.toBeNull();
  });

  it("criar no status inicial (BACKLOG) não carimba startedAt", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE); // default = BACKLOG
    createdTaskIds.push(task.id);
    expect(task.startedAt).toBeNull();
  });

  it("mover pela 1ª vez pra fora do inicial carimba startedAt; retomada não sobrescreve", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);
    expect(task.startedAt).toBeNull();

    await moveTask(task.id, "IN_PROGRESS", 0);
    const afterFirstMove = await getTask(task.id, SPACE);
    expect(afterFirstMove?.startedAt).not.toBeNull();
    const firstStartedAt = afterFirstMove!.startedAt;

    // Retomada: volta pro backlog e sai de novo — startedAt não muda.
    await moveTask(task.id, "BACKLOG", 0);
    await new Promise((r) => setTimeout(r, 20));
    await moveTask(task.id, "WAITING_CLIENT", 0);
    const afterResume = await getTask(task.id, SPACE);
    expect(afterResume?.startedAt).toBe(firstStartedAt);
  });
});

describe("8. conclusão gera completedAt", () => {
  it("mover para status concluído do espaço carimba completedAt", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);

    await moveTask(task.id, "DONE", 0);
    const done = await getTask(task.id, SPACE);
    expect(done?.completedAt).not.toBeNull();
  });

  it("reabrir (sair do concluído) limpa completedAt", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);

    await moveTask(task.id, "DONE", 0);
    await moveTask(task.id, "IN_PROGRESS", 0);
    const reopened = await getTask(task.id, SPACE);
    expect(reopened?.completedAt).toBeNull();
  });
});

describe("8b. cancelamento gera cancelledAt (relatório 'canceladas no período')", () => {
  const cancelledAtOf = async (id: string) =>
    (
      await prisma.task.findUniqueOrThrow({
        where: { id },
        select: { cancelledAt: true },
      })
    ).cancelledAt;

  it("cancelar pelo Kanban carimba; reabrir limpa", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);

    await moveTask(task.id, "CANCELLED", 0);
    expect(await cancelledAtOf(task.id)).toBeInstanceOf(Date);

    await moveTask(task.id, "TODO", 0);
    expect(await cancelledAtOf(task.id)).toBeNull();
  });

  it("cancelar pela edição carimba; editar outra coisa não mexe", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);

    await updateTask(
      task.id,
      { status: "CANCELLED" } as TaskUpdateInput,
      SPACE,
    );
    const first = await cancelledAtOf(task.id);
    expect(first).toBeInstanceOf(Date);

    await updateTask(task.id, { title: "renomeada" } as TaskUpdateInput, SPACE);
    expect(await cancelledAtOf(task.id)).toEqual(first);
  });

  it("nunca vai para o DTO do Kanban", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);
    await moveTask(task.id, "CANCELLED", 0);
    const dto = await getTask(task.id, SPACE);
    expect(dto).not.toHaveProperty("cancelledAt");
  });
});

describe("9. recorrência copia CONFIGURAÇÃO, nunca EXECUÇÃO", () => {
  it("a próxima ocorrência herda categoria/departamento/projeto/tempo previsto/responsável/cliente/checklist/âncora, mas não trackedSeconds/completedAt/startedAt/marcações do checklist", async () => {
    const member = await createTestUser([SPACE]);
    const client = await createTestClient(SPACE);

    const task = await createTask(
      minimalInput({
        status: "IN_PROGRESS", // já carimba startedAt na criação
        recurrence: "WEEKLY",
        dueDate: "2026-08-17T08:30:00.000Z", // segunda-feira
        category: "ATENDIMENTO",
        departamento: "atendimento",
        projectName: "Suporte semanal",
        estimatedMinutes: 45,
        assigneeId: member.id,
        clientId: client.id,
        checklist: [
          { text: "Revisar backlog", done: true, completedByName: "Fulano" },
          { text: "Enviar relatório", done: false },
        ],
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.startedAt).not.toBeNull();
    expect(task.recurrenceBaseDate).toBe("2026-08-17T08:30:00.000Z");

    // Simula execução real antes de concluir (o que NÃO deve ser copiado).
    await prisma.task.update({
      where: { id: task.id },
      data: { trackedSeconds: 3600 },
    });

    await moveTask(task.id, "DONE", 0); // gera a próxima ocorrência

    const nextOccurrence = await prisma.task.findFirst({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        recurrence: "WEEKLY",
        id: { not: task.id },
        title: task.title,
      },
      orderBy: { createdAt: "desc" },
    });
    expect(nextOccurrence).not.toBeNull();
    createdTaskIds.push(nextOccurrence!.id);

    // Configuração copiada.
    expect(nextOccurrence!.category).toBe("ATENDIMENTO");
    expect(nextOccurrence!.departamento).toBe("atendimento");
    expect(nextOccurrence!.projectName).toBe("Suporte semanal");
    expect(nextOccurrence!.estimatedMinutes).toBe(45);
    expect(nextOccurrence!.assigneeId).toBe(member.id);
    expect(nextOccurrence!.clientId).toBe(client.id);
    // Âncora da recorrência (Fase 9) — copiada sem alteração (nunca
    // recalculada a partir da ocorrência anterior).
    expect(nextOccurrence!.recurrenceBaseDate?.toISOString()).toBe(
      "2026-08-17T08:30:00.000Z",
    );
    // Mesmo dia da semana (segunda) e horário (08:30) da configuração
    // original — próxima segunda-feira, calendário real.
    expect(nextOccurrence!.dueDate?.toISOString()).toBe(
      "2026-08-24T08:30:00.000Z",
    );

    // Checklist: os ITENS são configuração (copiados); done/completedBy/
    // completedAt são execução da ocorrência anterior (NUNCA copiados).
    const nextChecklist = nextOccurrence!.checklist as {
      text: string;
      done: boolean;
      completedByName?: string | null;
    }[];
    expect(nextChecklist).toHaveLength(2);
    expect(nextChecklist.map((i) => i.text)).toEqual([
      "Revisar backlog",
      "Enviar relatório",
    ]);
    expect(nextChecklist.every((i) => i.done === false)).toBe(true);
    expect(nextChecklist[0].completedByName).toBeUndefined();

    // Execução NUNCA copiada — a nova ocorrência começa do zero.
    expect(nextOccurrence!.trackedSeconds).toBe(0);
    expect(nextOccurrence!.completedAt).toBeNull();
    expect(nextOccurrence!.startedAt).toBeNull();
    expect(nextOccurrence!.status).toBe("BACKLOG"); // status inicial do espaço
    // Space preservado (mesmo espaço da tarefa original).
    expect(nextOccurrence!.space).toBe(SPACE);
  });
});

describe("10. Space isolation", () => {
  it("getTask não enxerga tarefa de outro Space", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);

    const fromOtherSpace = await getTask(task.id, OTHER_SPACE);
    expect(fromOtherSpace).toBeNull();
  });

  it("updateTask não altera tarefa de outro Space (NotFoundError)", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);

    await expect(
      updateTask(task.id, { title: "Forjado" } as TaskUpdateInput, OTHER_SPACE),
    ).rejects.toThrow();

    const stillOriginal = await getTask(task.id, SPACE);
    expect(stillOriginal?.title).toBe(task.title);
  });
});

describe("11. dealTitle escopado por tenant/space (correção pós-#294, item 12)", () => {
  it("Task com dealId apontando pra Deal de outro Space: dealTitle fica null, nunca vaza o título externo", async () => {
    const foreignDeal = await prisma.deal.create({
      data: {
        tenantId: TENANT_ID,
        space: OTHER_SPACE,
        title: "Negócio Sigiloso de Outro Espaço",
        stage: "PROPOSAL_SENT",
      },
    });
    const task = await createTask(
      minimalInput({ dealId: foreignDeal.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    const fetched = await getTask(task.id, SPACE);
    expect(fetched?.dealTitle).toBeNull();

    await prisma.deal.delete({ where: { id: foreignDeal.id } });
  });

  it("Task com dealId real no MESMO tenant/space: dealTitle resolve normalmente", async () => {
    const deal = await prisma.deal.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: "Negócio Local de Teste",
        stage: "PROPOSAL_SENT",
      },
    });
    const task = await createTask(
      minimalInput({ dealId: deal.id }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    const fetched = await getTask(task.id, SPACE);
    expect(fetched?.dealTitle).toBe("Negócio Local de Teste");

    await prisma.deal.delete({ where: { id: deal.id } });
  });
});
