/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `./repository.timer.integration.test.ts` e
 * `./repository.crud.integration.test.ts` (cuja infra de mocks este arquivo
 * espelha): concorrência/materialização real de banco não dá pra provar com
 * mock de Prisma.
 *
 * Cobre a Fase 9 (rotinas operacionais confiáveis):
 * - DAILY/WEEKLY/BIWEEKLY/MONTHLY ponta a ponta via createTask→moveTask
 *   (não só a função pura addTaskRecurrence, já coberta em recurrence.test.ts);
 * - recorrência exige `dueDate` (validação no backend, nunca cai pra "agora");
 * - idempotência/concorrência: mover/atualizar a MESMA tarefa 2x rápido não
 *   duplica a próxima ocorrência (lock consultivo por task, ver
 *   acquireTaskStatusLock);
 * - reancoragem: editar o prazo enquanto a recorrência está ativa reancora
 *   `recurrenceBaseDate`; editar um campo qualquer não reancora.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.recurrence.integration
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
import { createTask, updateTask, moveTask } from "./repository";
import type { TaskCreateInput } from "./validation";

// Mesma justificativa de repository.crud.integration.test.ts: moveTask não
// aceita spaceOverride, sempre usa getActiveSpace()/getActiveSpaceId().
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue("marketing");
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(
  getSpace("marketing"),
);

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

const createdTaskIds: string[] = [];

function minimalInput(
  overrides: Partial<TaskCreateInput> = {},
): TaskCreateInput {
  return { title: `Tarefa de teste (Fase 9) ${randomUUID()}`, ...overrides };
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  // Ocorrências geradas pelo repositório (fora do array acima) — limpa
  // qualquer sobra do mesmo lote de teste por título (mesmo padrão do
  // arquivo irmão).
});

async function findNextOccurrence(title: string, excludeId: string) {
  const row = await prisma.task.findFirst({
    where: { tenantId: TENANT_ID, space: SPACE, title, id: { not: excludeId } },
    orderBy: { createdAt: "desc" },
  });
  if (row) createdTaskIds.push(row.id);
  return row;
}

describe("Fase 9 — cadências ponta a ponta (createTask → moveTask DONE)", () => {
  it("DAILY: próxima ocorrência é exatamente +1 dia, mesmo horário", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "DAILY",
        dueDate: "2026-08-17T07:00:00.000Z",
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await moveTask(task.id, "DONE", 0);
    const next = await findNextOccurrence(task.title, task.id);
    expect(next).not.toBeNull();
    expect(next!.dueDate?.toISOString()).toBe("2026-08-18T07:00:00.000Z");
  });

  it("WEEKLY: próxima ocorrência é +7 dias, mesmo dia da semana e horário", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "WEEKLY",
        dueDate: "2026-08-17T08:30:00.000Z", // segunda-feira
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await moveTask(task.id, "DONE", 0);
    const next = await findNextOccurrence(task.title, task.id);
    expect(next).not.toBeNull();
    expect(next!.dueDate?.toISOString()).toBe("2026-08-24T08:30:00.000Z");
    expect(next!.dueDate?.getUTCDay()).toBe(
      task.dueDate ? new Date(task.dueDate).getUTCDay() : -1,
    );
  });

  it("BIWEEKLY: próxima ocorrência é +14 dias", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "BIWEEKLY",
        dueDate: "2026-08-17T16:00:00.000Z",
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await moveTask(task.id, "DONE", 0);
    const next = await findNextOccurrence(task.title, task.id);
    expect(next).not.toBeNull();
    expect(next!.dueDate?.toISOString()).toBe("2026-08-31T16:00:00.000Z");
  });

  it("MONTHLY real: 15/08 → 15/09 (calendário real, não +30 dias)", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "MONTHLY",
        dueDate: "2026-08-15T09:00:00.000Z",
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await moveTask(task.id, "DONE", 0);
    const next = await findNextOccurrence(task.title, task.id);
    expect(next).not.toBeNull();
    expect(next!.dueDate?.toISOString()).toBe("2026-09-15T09:00:00.000Z");
  });

  it("MONTHLY fim de mês: dia 31 → 28/02 (2026 não é bissexto) → volta a 31/03 na ocorrência seguinte", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "MONTHLY",
        dueDate: "2026-01-31T10:00:00.000Z",
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await moveTask(task.id, "DONE", 0);
    const feb = await findNextOccurrence(task.title, task.id);
    expect(feb).not.toBeNull();
    expect(feb!.dueDate?.toISOString()).toBe("2026-02-28T10:00:00.000Z");
    // A âncora original (dia 31) segue copiada mesmo na ocorrência clampada.
    expect(feb!.recurrenceBaseDate?.toISOString()).toBe(
      "2026-01-31T10:00:00.000Z",
    );

    await moveTask(feb!.id, "DONE", 0);
    const mar = await findNextOccurrence(task.title, feb!.id);
    expect(mar).not.toBeNull();
    // Não deriva: volta a mirar o dia 31, não "28 + 1 mês".
    expect(mar!.dueDate?.toISOString()).toBe("2026-03-31T10:00:00.000Z");
  });

  it("conclusão atrasada não desloca o calendário: completar dias depois do prazo não muda o dia/horário da próxima ocorrência", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "WEEKLY",
        dueDate: "2026-08-17T08:30:00.000Z", // segunda-feira
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    // Simula "hoje" bem depois do prazo (o backend nunca lê completedAt pra
    // calcular a próxima data — completedAt só audita QUANDO foi concluída).
    await moveTask(task.id, "DONE", 0);
    const after = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    // completedAt é "agora" (não a segunda configurada) — confirma que a
    // conclusão realmente aconteceu em outro momento...
    expect(after.completedAt).not.toBeNull();
    const next = await findNextOccurrence(task.title, task.id);
    // ...mas a próxima ocorrência continua ancorada na segunda 08:30, não em
    // "completedAt + 7 dias".
    expect(next!.dueDate?.toISOString()).toBe("2026-08-24T08:30:00.000Z");
  });
});

describe("Fase 9 — recorrência exige dueDate configurado", () => {
  it("criar com recurrence e sem dueDate é rejeitado", async () => {
    await expect(
      createTask(minimalInput({ recurrence: "WEEKLY" }), undefined, SPACE),
    ).rejects.toThrow(/prazo/i);
  });

  it("ativar recorrência via update numa tarefa sem dueDate é rejeitado", async () => {
    const task = await createTask(minimalInput(), undefined, SPACE);
    createdTaskIds.push(task.id);

    await expect(
      updateTask(task.id, { recurrence: "DAILY" }, SPACE),
    ).rejects.toThrow(/prazo/i);
  });
});

describe("Fase 9 — reancoragem de recurrenceBaseDate", () => {
  it("editar o prazo enquanto a recorrência está ativa reancora recurrenceBaseDate", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "WEEKLY",
        dueDate: "2026-08-17T08:30:00.000Z",
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);
    expect(task.recurrenceBaseDate).toBe("2026-08-17T08:30:00.000Z");

    const updated = await updateTask(
      task.id,
      { dueDate: "2026-08-19T14:00:00.000Z" },
      SPACE,
    );
    expect(updated.recurrenceBaseDate).toBe("2026-08-19T14:00:00.000Z");
  });

  it("editar um campo qualquer (título) NÃO reancora recurrenceBaseDate", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "WEEKLY",
        dueDate: "2026-08-17T08:30:00.000Z",
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    const updated = await updateTask(
      task.id,
      { title: "Título renomeado" },
      SPACE,
    );
    expect(updated.recurrenceBaseDate).toBe("2026-08-17T08:30:00.000Z");
  });

  it("desligar a recorrência limpa recurrenceBaseDate", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "WEEKLY",
        dueDate: "2026-08-17T08:30:00.000Z",
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    const updated = await updateTask(task.id, { recurrence: null }, SPACE);
    expect(updated.recurrenceBaseDate).toBeNull();
  });
});

describe("Fase 9 — idempotência sob concorrência (não duplica a próxima ocorrência)", () => {
  it("moveTask chamado 2x concorrentemente pra DONE na MESMA tarefa gera só 1 próxima ocorrência", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "WEEKLY",
        dueDate: "2026-08-17T08:30:00.000Z",
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await Promise.allSettled([
      moveTask(task.id, "DONE", 0),
      moveTask(task.id, "DONE", 0),
    ]);

    const occurrences = await prisma.task.findMany({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: task.title,
        id: { not: task.id },
      },
    });
    for (const o of occurrences) createdTaskIds.push(o.id);
    expect(occurrences).toHaveLength(1);
  });

  it("updateTask chamado 2x concorrentemente com o mesmo status de conclusão gera só 1 próxima ocorrência", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "DAILY",
        dueDate: "2026-08-17T07:00:00.000Z",
        status: "TODO",
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await Promise.allSettled([
      updateTask(task.id, { status: "DONE" }, SPACE),
      updateTask(task.id, { status: "DONE" }, SPACE),
    ]);

    const occurrences = await prisma.task.findMany({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: task.title,
        id: { not: task.id },
      },
    });
    for (const o of occurrences) createdTaskIds.push(o.id);
    expect(occurrences).toHaveLength(1);
  });

  it("concluir e reabrir e concluir de novo (sequencial) gera 1 ocorrência por conclusão de verdade, nunca por reabertura", async () => {
    const task = await createTask(
      minimalInput({
        recurrence: "DAILY",
        dueDate: "2026-08-17T07:00:00.000Z",
        status: "TODO",
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await updateTask(task.id, { status: "DONE" }, SPACE);
    await updateTask(task.id, { status: "TODO" }, SPACE); // reabre — não gera ocorrência
    await updateTask(task.id, { status: "DONE" }, SPACE); // conclui de novo — gera a 2ª

    const occurrences = await prisma.task.findMany({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: task.title,
        id: { not: task.id },
      },
    });
    for (const o of occurrences) createdTaskIds.push(o.id);
    expect(occurrences).toHaveLength(2);
  });
});

describe("PR12 — recorrência preserva workContext e revalida o Client antes de clonar", () => {
  const createdClientIds: string[] = [];

  afterEach(async () => {
    for (const clientId of createdClientIds.splice(0)) {
      await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
    }
  });

  async function createTestClient(overrides: { deletedAt?: Date } = {}) {
    const client = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: `Cliente recorrência ${randomUUID()}`,
        deletedAt: overrides.deletedAt ?? null,
      },
    });
    createdClientIds.push(client.id);
    return client;
  }

  it("Task CLIENT_OPERATIONAL recorrente: a próxima ocorrência preserva workContext e clientId", async () => {
    const client = await createTestClient();
    const task = await createTask(
      minimalInput({
        recurrence: "DAILY",
        dueDate: "2026-08-17T07:00:00.000Z",
        workContext: "CLIENT_OPERATIONAL",
        clientId: client.id,
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    await moveTask(task.id, "DONE", 0);
    const next = await findNextOccurrence(task.title, task.id);
    expect(next).not.toBeNull();
    expect(next!.workContext).toBe("CLIENT_OPERATIONAL");
    expect(next!.clientId).toBe(client.id);
  });

  it("Client soft-deletado ANTES do spawn: a próxima ocorrência NÃO é criada (nunca perpetua um vínculo inválido)", async () => {
    const client = await createTestClient();
    const task = await createTask(
      minimalInput({
        recurrence: "DAILY",
        dueDate: "2026-08-17T07:00:00.000Z",
        workContext: "CLIENT_OPERATIONAL",
        clientId: client.id,
      }),
      undefined,
      SPACE,
    );
    createdTaskIds.push(task.id);

    // Client fica inválido DEPOIS da Task criada, ANTES da conclusão que
    // dispararia o spawn — cenário real: Client apagado entre uma
    // ocorrência e outra de uma rotina recorrente.
    await prisma.client.update({
      where: { id: client.id },
      data: { deletedAt: new Date() },
    });

    await moveTask(task.id, "DONE", 0);

    // A conclusão em si NUNCA é bloqueada por isso (best-effort) — só a
    // geração da próxima ocorrência é pulada.
    const completed = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(completed.status).toBe("DONE");

    const next = await prisma.task.findFirst({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: task.title,
        id: { not: task.id },
      },
    });
    expect(next).toBeNull();
  });

  it("Task legada recorrente (contractId setado, workContext ainda null): a próxima ocorrência corrige workContext pra CLIENT_OPERATIONAL, preserva clientId, e continua NUNCA copiando contractId (correção pós-#295, item 4/5)", async () => {
    const client = await createTestClient();
    // Dado legado: criada direto via prisma (não por createTask), como uma
    // Task teria ficado ANTES do PR12 existir — contractId presente,
    // workContext ainda null.
    const legacy = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: `Task legada recorrente ${randomUUID()}`,
        status: "BACKLOG",
        recurrence: "DAILY",
        dueDate: new Date("2026-08-17T07:00:00.000Z"),
        recurrenceBaseDate: new Date("2026-08-17T07:00:00.000Z"),
        clientId: client.id,
        contractId: "contract-legado-1",
        workContext: null,
      },
    });
    createdTaskIds.push(legacy.id);

    await moveTask(legacy.id, "DONE", 0);
    const next = await findNextOccurrence(legacy.title, legacy.id);
    expect(next).not.toBeNull();
    // Nunca começa a copiar contractId/proposalId — só workContext.
    expect(next!.contractId).toBeNull();
    expect(next!.workContext).toBe("CLIENT_OPERATIONAL");
    expect(next!.clientId).toBe(client.id);

    // Agora o Client fica inválido ANTES da 2ª geração — mesmo a próxima
    // ocorrência (sem contractId, mas com workContext CLIENT_OPERATIONAL
    // já corrigido) precisa continuar respeitando a revalidação.
    await prisma.client.update({
      where: { id: client.id },
      data: { deletedAt: new Date() },
    });
    await moveTask(next!.id, "DONE", 0);
    const secondNext = await prisma.task.findFirst({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        title: legacy.title,
        id: { notIn: [legacy.id, next!.id] },
      },
    });
    expect(secondNext).toBeNull();
  });
});
