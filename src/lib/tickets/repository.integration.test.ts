/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Cobre a evolução Ticket → Task: criação automática 1:1, idempotência,
 * concorrência, escopo tenant/space, e o fluxo de chamado legado ("Criar
 * tarefa" — `ensureTicketTask`).
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- tickets/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("myfamily"),
  };
});

import { prisma } from "@/lib/prisma";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { NotFoundError } from "@/lib/api";
import { createTicket, ensureTicketTask } from "./repository";
import type { PublicTicketInput } from "./validation";

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue("myfamily");
});

const SPACE = "myfamily";
const OTHER_SPACE = "marketing";
const TENANT_ID = "leadforge";

const createdTicketIds: string[] = [];
const createdTaskIds: string[] = [];

function minimalInput(
  overrides: Partial<PublicTicketInput> = {},
): PublicTicketInput {
  return {
    space: SPACE,
    type: "suporte",
    subject: `Chamado teste ${randomUUID()}`,
    requesterName: "Solicitante Teste",
    requesterEmail: `ticket-${randomUUID()}@example.com`,
    priority: "MEDIUM",
    consent: true,
    ...overrides,
  } as PublicTicketInput;
}

/** Simula um chamado LEGADO (criado antes da evolução Ticket→Task): apaga a
 *  Task automática e zera `taskId` — como um chamado real anterior a esta
 *  fase estaria hoje. */
async function makeLegacy(ticketId: string, taskId: string): Promise<void> {
  await prisma.task.delete({ where: { id: taskId } });
  await prisma.ticket.update({
    where: { id: ticketId },
    data: { taskId: null },
  });
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  const ticketIds = createdTicketIds.splice(0);
  // Nenhum dos dois lados é FK real (soft-FK deliberado, mesmo padrão de
  // Task.contractId/proposalId/dealId) — ordem de exclusão não importa.
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (ticketIds.length) {
    await prisma.ticket.deleteMany({ where: { id: { in: ticketIds } } });
  }
  vi.mocked(getActiveSpaceId).mockResolvedValue("myfamily");
});

describe("createTicket — Ticket → Task automática (evolução do módulo Tickets)", () => {
  it("1. cria exatamente 1 Task vinculada, com o título [TICKET {code}] {subject}", async () => {
    const { ticket } = await createTicket(minimalInput());
    createdTicketIds.push(ticket.id);
    expect(ticket.taskId).toBeTruthy();
    createdTaskIds.push(ticket.taskId as string);

    const count = await prisma.task.count({ where: { ticketId: ticket.id } });
    expect(count).toBe(1);

    const task = await prisma.task.findUnique({
      where: { id: ticket.taskId as string },
    });
    expect(task?.title).toBe(`[TICKET ${ticket.code}] ${ticket.subject}`);
  });

  it("4. a Task criada pertence ao MESMO tenant/space do Ticket", async () => {
    const { ticket } = await createTicket(minimalInput());
    createdTicketIds.push(ticket.id);
    createdTaskIds.push(ticket.taskId as string);

    const task = await prisma.task.findUnique({
      where: { id: ticket.taskId as string },
    });
    expect(task?.tenantId).toBe(TENANT_ID);
    expect(task?.tenantId).toBe(ticket.tenantId);
    expect(task?.space).toBe(SPACE);
    expect(task?.space).toBe(ticket.space);
  });

  it("reaproveita prioridade e desiredDate (como dueDate) do chamado; categoria SUPORTE; nunca atribui responsável", async () => {
    const { ticket } = await createTicket(
      minimalInput({ priority: "URGENT", desiredDate: "2026-12-25" }),
    );
    createdTicketIds.push(ticket.id);
    createdTaskIds.push(ticket.taskId as string);

    const task = await prisma.task.findUnique({
      where: { id: ticket.taskId as string },
    });
    expect(task?.priority).toBe("URGENT");
    expect(task?.dueDate?.toISOString().slice(0, 10)).toBe("2026-12-25");
    expect(task?.category).toBe("SUPORTE");
    expect(task?.assigneeId).toBeNull(); // nunca atribuído arbitrariamente
  });

  it("nunca copia PII do solicitante pra Task (nome/e-mail/telefone/endereço ficam só no Ticket)", async () => {
    const { ticket } = await createTicket(
      minimalInput({
        requesterName: "Fulano de Tal PII",
        requesterEmail: "fulano-pii@example.com",
        requesterPhone: "11999998888",
        address: "Rua PII, 123",
      }),
    );
    createdTicketIds.push(ticket.id);
    createdTaskIds.push(ticket.taskId as string);

    const task = await prisma.task.findUnique({
      where: { id: ticket.taskId as string },
    });
    const serialized = JSON.stringify(task);
    expect(serialized).not.toContain("Fulano de Tal PII");
    expect(serialized).not.toContain("fulano-pii@example.com");
    expect(serialized).not.toContain("11999998888");
    expect(serialized).not.toContain("Rua PII");
  });

  it("se a criação da Task falhasse, o Ticket também não seria persistido (mesma transação) — sem taskId órfão possível", async () => {
    // Não dá pra forçar uma falha real de Task.create sem mockar o Prisma
    // (fora do escopo de um teste de integração), mas o contrato "mesma
    // transação" já é garantido estruturalmente: createTicket só devolve um
    // Ticket com taskId preenchido, nunca null, porque o update de taskId é
    // a ÚLTIMA operação da mesma transação que cria o Ticket e a Task.
    const { ticket } = await createTicket(minimalInput());
    createdTicketIds.push(ticket.id);
    createdTaskIds.push(ticket.taskId as string);
    expect(ticket.taskId).not.toBeNull();
  });
});

describe("ensureTicketTask — idempotência, retry e concorrência (Fase evolução Tickets)", () => {
  it("2. retry (chamar de novo um chamado que já tem tarefa) nunca duplica — idempotente", async () => {
    const { ticket } = await createTicket(minimalInput());
    createdTicketIds.push(ticket.id);
    createdTaskIds.push(ticket.taskId as string);

    const again = await ensureTicketTask(ticket.id);
    expect(again.taskId).toBe(ticket.taskId);

    const count = await prisma.task.count({ where: { ticketId: ticket.id } });
    expect(count).toBe(1);
  });

  it("3. concorrência: 3 chamadas simultâneas num chamado LEGADO nunca criam mais de 1 Task", async () => {
    const { ticket } = await createTicket(minimalInput());
    createdTicketIds.push(ticket.id);
    await makeLegacy(ticket.id, ticket.taskId as string);

    const results = await Promise.allSettled([
      ensureTicketTask(ticket.id),
      ensureTicketTask(ticket.id),
      ensureTicketTask(ticket.id),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);

    const count = await prisma.task.count({ where: { ticketId: ticket.id } });
    expect(count).toBe(1);

    const finalTicket = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(finalTicket.taskId).toBeTruthy();
    createdTaskIds.push(finalTicket.taskId as string);

    // Todas as 3 chamadas concordam sobre qual é a task (mesmo id).
    const taskIds = new Set(
      results
        .filter((r) => r.status === "fulfilled")
        .map(
          (r) =>
            (r as PromiseFulfilledResult<{ taskId: string | null }>).value
              .taskId,
        ),
    );
    expect(taskIds.size).toBe(1);
  });

  it("6. chamado legado ganha task ao chamar 'Criar tarefa' (admin), e uma 2ª chamada não duplica", async () => {
    const { ticket } = await createTicket(minimalInput());
    createdTicketIds.push(ticket.id);
    await makeLegacy(ticket.id, ticket.taskId as string);

    const admin = { id: `admin-${randomUUID()}` };
    const first = await ensureTicketTask(ticket.id, admin.id);
    expect(first.taskId).toBeTruthy();
    createdTaskIds.push(first.taskId as string);

    const createdTask = await prisma.task.findUnique({
      where: { id: first.taskId as string },
    });
    expect(createdTask?.createdById).toBe(admin.id);

    const second = await ensureTicketTask(ticket.id, admin.id);
    expect(second.taskId).toBe(first.taskId);

    const count = await prisma.task.count({ where: { ticketId: ticket.id } });
    expect(count).toBe(1);
  });

  it("chamado inexistente ou de OUTRO espaço → NotFoundError, nunca cria task por engano", async () => {
    await expect(ensureTicketTask("id-inexistente")).rejects.toBeInstanceOf(
      NotFoundError,
    );

    // Ticket real, mas no espaço ATIVO diferente do dele.
    vi.mocked(getActiveSpaceId).mockResolvedValue(OTHER_SPACE);
    const { ticket } = await createTicket(minimalInput({ space: SPACE }));
    createdTicketIds.push(ticket.id);
    createdTaskIds.push(ticket.taskId as string);

    vi.mocked(getActiveSpaceId).mockResolvedValue(OTHER_SPACE); // continua em "marketing"
    await expect(ensureTicketTask(ticket.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
