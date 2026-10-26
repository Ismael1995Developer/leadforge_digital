/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `repository.timer.integration.test.ts`.
 *
 * Cobre o BUG corrigido na 2C, etapa 0 (`docs/tickets-2c-fila-sla.md`, B1):
 * `assertTicketExecutionAllowed` (a guarda de execução de Tasks originadas de
 * chamado) buscava o Ticket sem `deferredUntil` e não repassava o campo para
 * `executionBlockReason`. Resultado: um chamado ADIADO (`triageState =
 * "DEFERRED"`) nunca liberava a execução, mesmo com a data já vencida — a
 * Task ficava bloqueada para sempre, tanto pelo Kanban (`updateTask`,
 * `moveTask`) quanto pelo cronômetro (`startTimerSession`).
 *
 * `executionBlockReason`/`isExecutionAllowed` (`lib/tickets/triage.ts`) já
 * eram cobertas por teste unitário e estavam corretas — o defeito era só na
 * FIAÇÃO deste módulo (campo faltando no `select` + no objeto passado à
 * função pura). Este arquivo prova a fiação, não reimplementa a regra.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- ticket-execution-gate.integration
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
import type { TicketBillingKind, TicketTriageState } from "@prisma/client";
import { updateTask, moveTask, startTimerSession } from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "myfamily";
// Coluna inicial do board MyFamily — sair dela é "comecei" (ver
// `Back_end/src/lib/spaces/config.ts`, board de myfamily: defaultStatus "TODO").
const DEFAULT_STATUS = "TODO";
const NEXT_STATUS = "IN_PROGRESS";

let seq = Math.floor(Date.now() / 1000); // evita colisão de `number` entre execuções

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
});

const taskIds: string[] = [];
const ticketIds: string[] = [];
const userIds: string[] = [];

async function createTestUser() {
  const user = await prisma.user.create({
    data: {
      email: `ticket-gate-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador Guarda de Execução",
      role: "colaborador",
      spaces: [SPACE],
    },
  });
  userIds.push(user.id);
  return user;
}

/** Chamado + Task 1:1, como a abertura real produz (mesmo padrão de
 *  `novoChamado` em `lib/tickets/project-link.integration.test.ts`). */
async function createTicketWithTask(opts: {
  triageState: TicketTriageState;
  billingKind: TicketBillingKind;
  deferredUntil?: Date | null;
}) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Task de chamado ${randomUUID()}`,
      status: DEFAULT_STATUS,
    },
    select: { id: true },
  });
  taskIds.push(task.id);

  seq += 1;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      number: seq,
      code: `MF-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
      triageState: opts.triageState,
      billingKind: opts.billingKind,
      billable: opts.billingKind === "BILLABLE",
      triagedAt: new Date(),
      deferredUntil: opts.deferredUntil ?? null,
    },
  });
  ticketIds.push(ticket.id);
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: ticket.id },
  });
  return { ticket, taskId: task.id };
}

/** As TRÊS portas que precisam concordar: PATCH (updateTask), drag-and-drop
 *  (moveTask) e o cronômetro (startTimerSession) — todas chamam a MESMA
 *  `assertTicketExecutionAllowed` por baixo. */
async function tryAllEntryPoints(
  taskId: string,
  userId: string,
): Promise<Array<{ label: string; blocked: boolean; message?: string }>> {
  const results: Array<{ label: string; blocked: boolean; message?: string }> =
    [];

  for (const [label, run] of [
    [
      "updateTask (PATCH/Kanban)",
      () => updateTask(taskId, { status: NEXT_STATUS }, SPACE),
    ],
    ["moveTask (drag-and-drop)", () => moveTask(taskId, NEXT_STATUS, 0)],
    [
      "startTimerSession (cronômetro)",
      () => startTimerSession(taskId, userId, "HUMAN", SPACE),
    ],
  ] as const) {
    try {
      await run();
      results.push({ label, blocked: false });
    } catch (err) {
      results.push({
        label,
        blocked: err instanceof ConflictError,
        message: err instanceof Error ? err.message : undefined,
      });
    }
  }
  return results;
}

/** Estado da Task/sessão antes de cada tentativa, para as três portas
 *  partirem sempre do mesmo ponto (TODO, sem sessão ativa). */
async function resetTaskState(taskId: string) {
  await prisma.taskActiveSession.deleteMany({ where: { taskId } });
  await prisma.task.update({
    where: { id: taskId },
    data: { status: DEFAULT_STATUS, startedAt: null },
  });
}

afterEach(async () => {
  const tIds = taskIds.splice(0);
  const kIds = ticketIds.splice(0);
  const uIds = userIds.splice(0);
  if (tIds.length) {
    await prisma.taskActiveSession.deleteMany({
      where: { taskId: { in: tIds } },
    });
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: tIds } },
    });
  }
  if (kIds.length) {
    await prisma.ticket.deleteMany({ where: { id: { in: kIds } } });
  }
  if (tIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: tIds } } });
  }
  for (const id of uIds) {
    await prisma.user.delete({ where: { id } }).catch(() => {});
  }
  vi.restoreAllMocks();
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
});

describe("guarda de execução — chamado ADIADO (bug corrigido, 2C etapa 0)", () => {
  it("ANTES do vencimento: as três portas continuam bloqueadas", async () => {
    const user = await createTestUser();
    const amanha = new Date(Date.now() + 24 * 3600 * 1000);
    const { taskId } = await createTicketWithTask({
      triageState: "DEFERRED",
      billingKind: "BILLABLE",
      deferredUntil: amanha,
    });

    for (const r of await tryAllEntryPoints(taskId, user.id)) {
      expect(r.blocked, `${r.label} deveria bloquear antes do vencimento`).toBe(
        true,
      );
      expect(r.message).toMatch(/adiado/i);
      await resetTaskState(taskId);
    }
  });

  it('"durante" — no instante em que a data vence, libera (comparação é >=)', async () => {
    const user = await createTestUser();
    // Poucos segundos no passado: já cruzou o vencimento, sem depender de
    // precisão de milissegundo (o limite exato já é coberto no nível puro
    // por `triage.test.ts`; aqui a preocupação é a FIAÇÃO com o banco real).
    const acabouDeVencer = new Date(Date.now() - 3_000);
    const { taskId } = await createTicketWithTask({
      triageState: "DEFERRED",
      billingKind: "BILLABLE",
      deferredUntil: acabouDeVencer,
    });

    for (const r of await tryAllEntryPoints(taskId, user.id)) {
      expect(
        r.blocked,
        `${r.label} deveria liberar assim que a data vence`,
      ).toBe(false);
      await resetTaskState(taskId);
    }
  });

  it("DEPOIS do vencimento (bem depois): as três portas liberam — é o bug relatado", async () => {
    const user = await createTestUser();
    const ontem = new Date(Date.now() - 24 * 3600 * 1000);
    const { taskId } = await createTicketWithTask({
      triageState: "DEFERRED",
      billingKind: "BILLABLE",
      deferredUntil: ontem,
    });

    for (const r of await tryAllEntryPoints(taskId, user.id)) {
      expect(r.blocked, `${r.label} deveria liberar depois do vencimento`).toBe(
        false,
      );
      await resetTaskState(taskId);
    }

    // Efeito de verdade: a Task saiu da coluna inicial e ganhou `startedAt`.
    const updated = await updateTask(taskId, { status: NEXT_STATUS }, SPACE);
    expect(updated.status).toBe(NEXT_STATUS);
    expect(updated.startedAt).not.toBeNull();
  });

  it("sem data de adiamento: continua bloqueado (não regride para 'sempre libera')", async () => {
    const user = await createTestUser();
    const { taskId } = await createTicketWithTask({
      triageState: "DEFERRED",
      billingKind: "BILLABLE",
      deferredUntil: null,
    });

    for (const r of await tryAllEntryPoints(taskId, user.id)) {
      expect(r.blocked, `${r.label} deveria bloquear sem data`).toBe(true);
      expect(r.message).toMatch(/não definida/i);
      await resetTaskState(taskId);
    }
  });

  it("coberto por projeto/garantia: libera mesmo ANTES da data — não há cobrança pendente de aval", async () => {
    const user = await createTestUser();
    const amanha = new Date(Date.now() + 24 * 3600 * 1000);
    const { taskId } = await createTicketWithTask({
      triageState: "DEFERRED",
      billingKind: "NON_BILLABLE_PROJECT",
      deferredUntil: amanha,
    });

    for (const r of await tryAllEntryPoints(taskId, user.id)) {
      expect(
        r.blocked,
        `${r.label} não deveria bloquear bug de Beta/garantia`,
      ).toBe(false);
      await resetTaskState(taskId);
    }
  });
});

describe("guarda de execução — autorização financeira pendente NÃO é ignorada", () => {
  it("AWAITING_CLIENT_APPROVAL faturável: as três portas continuam bloqueadas, sem relação com `deferredUntil`", async () => {
    const user = await createTestUser();
    const { taskId } = await createTicketWithTask({
      triageState: "AWAITING_CLIENT_APPROVAL",
      billingKind: "BILLABLE",
      // Mesmo com uma data de adiamento presente e já vencida no registro
      // (não deveria acontecer no fluxo real, mas prova que o ramo
      // AWAITING_CLIENT_APPROVAL nunca lê `deferredUntil`), continua travado.
      deferredUntil: new Date(Date.now() - 24 * 3600 * 1000),
    });

    for (const r of await tryAllEntryPoints(taskId, user.id)) {
      expect(
        r.blocked,
        `${r.label} deveria manter a aprovação financeira pendente`,
      ).toBe(true);
      expect(r.message).toMatch(/aprovação do solicitante/i);
      await resetTaskState(taskId);
    }
  });

  it("PENDING_TRIAGE: continua bloqueado (sem estimativa, sem decisão)", async () => {
    const user = await createTestUser();
    const { taskId } = await createTicketWithTask({
      triageState: "PENDING_TRIAGE",
      billingKind: "PENDING",
    });

    for (const r of await tryAllEntryPoints(taskId, user.id)) {
      expect(r.blocked, `${r.label} deveria exigir triagem`).toBe(true);
      expect(r.message).toMatch(/triagem/i);
      await resetTaskState(taskId);
    }
  });
});

describe("Play HUMAN promove chamado e tarefa para atendimento", () => {
  it("READY + IN_QUEUE → ticket IN_PROGRESS e task IN_PROGRESS", async () => {
    const user = await createTestUser();
    const { ticket, taskId } = await createTicketWithTask({
      triageState: "READY",
      billingKind: "NON_BILLABLE_OTHER",
    });
    await prisma.ticket.update({
      where: { id: ticket.id },
      data: { status: "IN_QUEUE" },
    });
    await resetTaskState(taskId);

    await startTimerSession(taskId, user.id, "HUMAN", SPACE);

    const [taskRow, ticketRow] = await Promise.all([
      prisma.task.findUniqueOrThrow({ where: { id: taskId } }),
      prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }),
    ]);
    expect(taskRow.status).toBe("IN_PROGRESS");
    expect(taskRow.startedAt).not.toBeNull();
    expect(ticketRow.status).toBe("IN_PROGRESS");
  });

  it("AI não promove status do ticket nem da tarefa", async () => {
    const user = await createTestUser();
    const { ticket, taskId } = await createTicketWithTask({
      triageState: "READY",
      billingKind: "NON_BILLABLE_OTHER",
    });
    await prisma.ticket.update({
      where: { id: ticket.id },
      data: { status: "IN_QUEUE" },
    });
    await resetTaskState(taskId);

    await startTimerSession(taskId, user.id, "AI", SPACE);

    const [taskRow, ticketRow] = await Promise.all([
      prisma.task.findUniqueOrThrow({ where: { id: taskId } }),
      prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }),
    ]);
    expect(taskRow.status).toBe(DEFAULT_STATUS);
    expect(ticketRow.status).toBe("IN_QUEUE");
  });
});
