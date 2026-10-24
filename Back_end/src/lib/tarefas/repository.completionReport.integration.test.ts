/**

 * Parecer da execução — Task vinculada a Ticket.

 * Postgres real (leadforge_test). SMTP mockado.

 *

 * Regra: e-mail só quando o Ticket vai a RESOLVED (todas as Tasks fechadas).
 * Desde a 2D o parecer viaja no pedido de confirmação da conclusão
 * (`ticket.closure_confirmation_requested`, fila de horário comercial —
 * sempre aberta nos testes, ver `vitest.setup.ts`).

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

    sendEmail: vi.fn().mockResolvedValue({ success: true }),
  };
});

import { prisma } from "@backend/lib/prisma";

import { getSpace, type SpaceId } from "@backend/lib/spaces/config";

import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";

import { sendEmail } from "@backend/lib/email/sender";

import { BadRequestError, ConflictError } from "@backend/lib/api";

import { createTask, updateTask, moveTask } from "./repository";

import {
  createAdditionalTicketTask,
  updateTicket,
} from "@backend/lib/tickets/repository";

import { COMPLETION_REPORT_REQUIRED_MESSAGE } from "./completion-report";

import { TICKET_CLOSE_REQUIRES_TASKS_DONE } from "@backend/lib/tickets/task-closure";

const TENANT = "leadforge";

const SPACE: SpaceId = "myfamily";

const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;

const taskIds: string[] = [];

const ticketIds: string[] = [];

let seq = Math.floor(Date.now() / 1000);

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);

  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));

  sendEmailMock.mockClear();

  sendEmailMock.mockResolvedValue({ success: true });
});

afterEach(async () => {
  const tIds = taskIds.splice(0);

  const kIds = ticketIds.splice(0);

  if (tIds.length) {
    for (const id of tIds) {
      await prisma.commercialFlowEvent.deleteMany({
        where: {
          type: "ticket.execution_completed",

          metadata: { path: ["taskId"], equals: id },
        },
      });
    }

    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: kIds } },
    });

    await prisma.emailDeliveryQueue.deleteMany({
      where: { ticketId: { in: kIds } },
    });

    await prisma.taskActiveSession.deleteMany({
      where: { taskId: { in: tIds } },
    });

    await prisma.taskTimeEntry.deleteMany({ where: { taskId: { in: tIds } } });

    await prisma.task.deleteMany({ where: { id: { in: tIds } } });
  }

  if (kIds.length) {
    await prisma.ticket.deleteMany({ where: { id: { in: kIds } } });
  }
});

async function linkTicket(opts?: { email?: string | null }) {
  const task = await createTask({ title: `Task OS ${randomUUID()}` }, SPACE);

  taskIds.push(task.id);

  seq += 1;

  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT,

      space: SPACE,

      number: seq,

      code: `MF-${seq}`,

      protocol: `OS-2026-${String(seq).padStart(6, "0")}`,

      protocolYear: 2026,

      protocolSeq: seq,

      type: "suporte",

      subject: "Assunto do chamado",

      requesterName: "Solicitante",

      requesterEmail:
        opts?.email === null
          ? " "
          : (opts?.email ?? `req-${randomUUID()}@example.test`),

      taskId: task.id,

      triageState: "READY",

      billingKind: "NON_BILLABLE_OTHER",

      billable: false,

      triagedAt: new Date(),
    },
  });

  ticketIds.push(ticket.id);

  await prisma.task.update({
    where: { id: task.id },

    data: { ticketId: ticket.id },
  });

  return { taskId: task.id, ticketId: ticket.id, ticket };
}

describe("completionReport — Task↔Ticket", () => {
  it("1. Task sem Ticket conclui como antes (sem parecer)", async () => {
    const task = await createTask({ title: "Avulsa" }, SPACE);

    taskIds.push(task.id);

    const done = await updateTask(task.id, { status: "DONE" }, SPACE);

    expect(done.status).toBe("DONE");

    expect(done.completionReport).toBeNull();

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("2–4. Task com Ticket exige parecer; salva com DONE e resolve Ticket", async () => {
    const { taskId, ticketId } = await linkTicket();

    await expect(
      updateTask(taskId, { status: "DONE" }, SPACE),
    ).rejects.toBeInstanceOf(BadRequestError);

    await expect(updateTask(taskId, { status: "DONE" }, SPACE)).rejects.toThrow(
      COMPLETION_REPORT_REQUIRED_MESSAGE,
    );

    const done = await updateTask(
      taskId,

      { status: "DONE", completionReport: "  Ajuste aplicado e testado.  " },

      SPACE,
    );

    expect(done.status).toBe("DONE");

    expect(done.completionReport).toBe("Ajuste aplicado e testado.");

    expect(done.completedAt).not.toBeNull();

    const ticket = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });

    expect(ticket.status).toBe("RESOLVED");

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });

  it("5. com 2 Tasks, só a última conclusao resolve e envia e-mail", async () => {
    const { ticketId } = await linkTicket();

    const extra = await createAdditionalTicketTask(ticketId);

    expect(extra.status).toBe("OPEN");

    const linked = await prisma.task.findMany({
      where: { ticketId, deletedAt: null },

      orderBy: { createdAt: "asc" },
    });

    expect(linked).toHaveLength(2);

    for (const t of linked) taskIds.push(t.id);

    await updateTask(
      linked[0].id,

      { status: "DONE", completionReport: "Primeira feita." },

      SPACE,
    );

    let ticket = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });

    expect(ticket.status).toBe("OPEN");

    expect(sendEmailMock).not.toHaveBeenCalled();

    await updateTask(
      linked[1].id,

      { status: "DONE", completionReport: "Segunda feita." },

      SPACE,
    );

    ticket = await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } });

    expect(ticket.status).toBe("RESOLVED");

    expect(sendEmailMock).toHaveBeenCalledTimes(1);

    const html = sendEmailMock.mock.calls[0][0].html as string;

    expect(html).toContain("Primeira feita.");

    expect(html).toContain("Segunda feita.");

    expect(html).toContain("Confirmar conclusão");
  });

  it("6. bloquear fechar Ticket com Task aberta", async () => {
    const { ticketId } = await linkTicket();

    await expect(
      updateTicket(ticketId, { status: "RESOLVED" }),
    ).rejects.toBeInstanceOf(ConflictError);

    await expect(
      updateTicket(ticketId, { status: "RESOLVED" }),
    ).rejects.toThrow(TICKET_CLOSE_REQUIRES_TASKS_DONE);
  });

  it("7. requester recebe e-mail no resolve; From UPDATES", async () => {
    const { taskId, ticket } = await linkTicket();

    await updateTask(
      taskId,

      { status: "DONE", completionReport: "Correção aplicada." },

      SPACE,
    );

    expect(sendEmailMock).toHaveBeenCalledTimes(1);

    const arg = sendEmailMock.mock.calls[0][0];

    expect(arg.to).toBe(ticket.requesterEmail);

    expect(arg.senderProfile).toBe("UPDATES");

    expect(arg.subject).toMatch(/Confirme a conclusão do chamado/);

    expect(arg.cc).toBeUndefined();

    expect(arg.html).toContain("Correção aplicada.");
  });

  it("11. parecer escapado no HTML", async () => {
    const { taskId } = await linkTicket();

    await updateTask(
      taskId,

      {
        status: "DONE",

        completionReport: "<img src=x onerror=alert(1)> ok",
      },

      SPACE,
    );

    const html = sendEmailMock.mock.calls[0][0].html as string;

    expect(html).not.toContain("<img");

    expect(html).toContain("&lt;img");
  });

  it("12. sem requesterEmail válido → RESOLVED + sem SMTP", async () => {
    const { taskId, ticketId } = await linkTicket({ email: "nao-e-email" });

    const done = await updateTask(
      taskId,

      { status: "DONE", completionReport: "Feito sem e-mail." },

      SPACE,
    );

    expect(done.status).toBe("DONE");

    const ticket = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });

    expect(ticket.status).toBe("RESOLVED");

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("13. SMTP failure → Task e Ticket continuam fechados", async () => {
    sendEmailMock.mockResolvedValue({
      success: false,

      error: "smtp down",
    });

    const { taskId, ticketId } = await linkTicket();

    const done = await updateTask(
      taskId,

      { status: "DONE", completionReport: "Feito com falha SMTP." },

      SPACE,
    );

    expect(done.status).toBe("DONE");

    expect(done.completionReport).toBe("Feito com falha SMTP.");

    const ticket = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });

    expect(ticket.status).toBe("RESOLVED");
  });

  it("14. request duplicado não envia duas vezes", async () => {
    const { taskId } = await linkTicket();

    await updateTask(
      taskId,

      { status: "DONE", completionReport: "Uma vez." },

      SPACE,
    );

    expect(sendEmailMock).toHaveBeenCalledTimes(1);

    await expect(
      updateTask(
        taskId,

        { status: "DONE", completionReport: "de novo" },

        SPACE,
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });

  it("Kanban (moveTask) bloqueia conclusão com Ticket", async () => {
    const { taskId } = await linkTicket();

    await expect(moveTask(taskId, "DONE", 0)).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });
});
