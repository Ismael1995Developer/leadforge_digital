/**
 * Encerramento do chamado (2D) contra o Postgres real (leadforge_test):
 * conclusão → pedido de confirmação → aceite | contestação | prazo vencido |
 * decisão do gestor → avaliação. SMTP sempre mockado.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/closure.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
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
  return { ...actual, sendEmail: vi.fn() };
});
// Horário comercial controlado por teste (padrão: aberto).
vi.mock("@backend/lib/email/business-hours", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/business-hours")>();
  return { ...real, evaluateBusinessHours: vi.fn() };
});

// A varredura da fila é global: sem isto, as fases de aviso/sino dela
// disputariam os chamados de OUTRAS suítes rodando em paralelo no mesmo
// banco. Aqui só a fase de encerramento automático interessa.
vi.mock("@backend/lib/tickets/queue-email", () => ({
  deliverQueueEnteredEmail: vi.fn().mockResolvedValue({ outcome: "SKIPPED" }),
  deliverExecutionStartedEmail: vi
    .fn()
    .mockResolvedValue({ outcome: "SKIPPED" }),
}));
vi.mock("@backend/lib/tickets/notifications", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/tickets/notifications")>();
  return { ...actual, notifyTicketTeamSafe: vi.fn().mockResolvedValue(null) };
});

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { evaluateBusinessHours } from "@backend/lib/email/business-hours";
import { processEmailDeliveryById } from "@backend/lib/email/business-hours-sweep";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { createTask, updateTask } from "@backend/lib/tarefas/repository";
import { createAdditionalTicketTask, updateTicket } from "./repository";
import { hashApprovalToken } from "./approval";
import { getTicketCalendar } from "./calendar-repository";
import { businessDeadline } from "./closure";
import {
  autoCloseCycle,
  closureConfirmationEmailKey,
  decideClosureAsManager,
  listAutoCloseCandidates,
  peekClosureToken,
  respondToClosure,
  submitFeedback,
} from "./closure-repository";
import { issueTicketActionToken } from "./closure-delivery";
import {
  notifyClosureContested,
  sendClosureCompletedEmail,
} from "./closure-notify";
import { AUTO_CLOSE_SENTENCE } from "./closure-email";
import { runTicketQueueSweep } from "./queue-sweep";

const TENANT = "leadforge";
const OTHER_TENANT = "c-closure-outro";
const SPACE = "myfamily";
const TZ = "America/Sao_Paulo";
const MANAGER_ID = `manager-${randomUUID()}`;
const FAR_FUTURE = new Date("2027-06-01T15:00:00.000Z");

const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;
const hoursMock = vi.mocked(evaluateBusinessHours);

const ticketIds: string[] = [];
const taskIds: string[] = [];

/**
 * Número aleatório numa faixa que nenhuma outra suíte usa — nunca sequencial:
 * `createTicket` (outras suítes, em paralelo) aloca `max(number) + 1`, e uma
 * sequência fixa aqui colidiria com esse próximo número.
 */
const randomNumber = () => 1_000_000 + Math.floor(Math.random() * 90_000_000);

function aberto() {
  hoursMock.mockImplementation(async (now = new Date()) => ({
    open: true,
    nextOpening: now,
    timezone: TZ,
  }));
}

beforeEach(() => {
  aberto();
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue({ success: true, messageId: "mock" });
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  if (t.length) {
    await prisma.notification.deleteMany({
      where: { entityType: "ticket", entityId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.emailDeliveryQueue.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) {
    await prisma.taskTimeEntry.deleteMany({ where: { taskId: { in: k } } });
    await prisma.task.deleteMany({ where: { id: { in: k } } });
  }
});

async function newTicket(
  opts: {
    tenantId?: string;
    space?: string;
    billingKind?: "NON_BILLABLE_OTHER" | "BILLABLE";
  } = {},
) {
  const n = randomNumber();
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: opts.tenantId ?? TENANT,
      space: opts.space ?? SPACE,
      number: n,
      code: `MF-C${n}`,
      // Sem protocolYear/protocolSeq: não entra na sequência do protocolo real.
      protocol: `OS-TESTE-C${n}`,
      type: "suporte",
      subject: "Assunto do chamado",
      description: "Pedido original do solicitante.",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      priority: "LOW",
      triageState: "READY",
      billingKind: opts.billingKind ?? "NON_BILLABLE_OTHER",
      billable: opts.billingKind === "BILLABLE",
      triagedAt: new Date(),
    },
  });
  ticketIds.push(ticket.id);
  return ticket;
}

/** Chamado com uma Task vinculada, ainda aberta. */
async function ticketWithTask(opts: Parameters<typeof newTicket>[0] = {}) {
  const task = await createTask({ title: `Task OS ${randomUUID()}` }, SPACE);
  taskIds.push(task.id);
  const ticket = await newTicket(opts);
  await prisma.ticket.update({
    where: { id: ticket.id },
    data: { taskId: task.id },
  });
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: ticket.id },
  });
  return { ticket, taskId: task.id };
}

function tokenFromEmails(pattern: RegExp): string {
  for (const [arg] of [...sendEmailMock.mock.calls].reverse()) {
    const m = String(arg.html ?? "").match(pattern);
    if (m) return m[1];
  }
  throw new Error("token não encontrado nos e-mails enviados");
}
const confirmationToken = () =>
  tokenFromEmails(/encerramento\?t=([a-f0-9]{64})/);
const feedbackToken = () => tokenFromEmails(/avaliacao\?t=([a-f0-9]{64})/);

/** Conclui a execução (parecer + DONE) e devolve o ciclo aberto e o token. */
async function concludeExecution(report = "Ajuste aplicado e testado.") {
  const { ticket, taskId } = await ticketWithTask();
  await updateTask(taskId, { status: "DONE", completionReport: report }, SPACE);
  const cycle = await prisma.ticketClosureCycle.findFirstOrThrow({
    where: { ticketId: ticket.id, status: "AWAITING_REQUESTER" },
  });
  return { ticket, taskId, cycle, token: confirmationToken() };
}

const localDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });

describe("conclusão da execução", () => {
  it("1–3. Task concluída leva a AGUARDANDO confirmação, não fecha, e envia o pedido", async () => {
    const { ticket, cycle, token } = await concludeExecution();
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("RESOLVED");
    expect(row.closedAt).toBeNull();
    expect(row.closureReason).toBeNull();

    expect(cycle.cycle).toBe(1);
    expect(cycle.deliveredAt).not.toBeNull();
    expect(cycle.deadlineAt).not.toBeNull();
    expect(cycle.tokenHash).toBe(hashApprovalToken(token));

    const arg = sendEmailMock.mock.calls[0][0];
    expect(arg.subject).toBe(
      `Confirme a conclusão do chamado ${ticket.protocol}`,
    );
    expect(arg.to).toBe(ticket.requesterEmail);
    expect(arg.cc).toBeUndefined();
    expect(arg.html).toContain("Ajuste aplicado e testado.");

    const tipos = (
      await prisma.commercialFlowEvent.findMany({
        where: { ticketId: ticket.id },
        select: { type: true },
      })
    ).map((e) => e.type);
    expect(tipos).toEqual(
      expect.arrayContaining([
        "ticket.execution_completed",
        "ticket.closure_confirmation_requested",
      ]),
    );
  });

  it("4. fora do expediente o pedido vai para a fila; a entrega posterior define o prazo", async () => {
    const abre = new Date("2026-10-13T11:00:00.000Z");
    hoursMock.mockImplementation(async () => ({
      open: false,
      nextOpening: abre,
      timezone: TZ,
    }));
    const { ticket, taskId } = await ticketWithTask();
    await updateTask(
      taskId,
      { status: "DONE", completionReport: "Feito à noite." },
      SPACE,
    );
    expect(sendEmailMock).not.toHaveBeenCalled();

    const cycle = await prisma.ticketClosureCycle.findFirstOrThrow({
      where: { ticketId: ticket.id },
    });
    expect(cycle.deliveredAt).toBeNull();
    expect(cycle.tokenHash).toBeNull();
    const queued = await prisma.emailDeliveryQueue.findFirstOrThrow({
      where: { idempotencyKey: closureConfirmationEmailKey(cycle.id) },
    });
    expect(queued.status).toBe("WAITING");
    expect(queued.scheduledFor.toISOString()).toBe(abre.toISOString());

    // Sem entrega não há prazo correndo: nunca fecha por timeout.
    expect(await autoCloseCycle(cycle.id, FAR_FUTURE)).toEqual({
      closed: false,
    });

    aberto();
    expect(await processEmailDeliveryById(queued.id, abre)).toBe("sent");
    const delivered = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: cycle.id },
    });
    expect(delivered.deliveredAt?.toISOString()).toBe(abre.toISOString());
    const minimo = businessDeadline(abre, 2, await getTicketCalendar());
    expect(delivered.deadlineAt!.getTime()).toBeGreaterThanOrEqual(
      minimo!.getTime(),
    );
  });

  it("sem parecer não há o que confirmar: status manual RESOLVED é recusado", async () => {
    const { ticket, taskId } = await ticketWithTask();
    await prisma.task.update({
      where: { id: taskId },
      data: { status: "DONE", completedAt: new Date() },
    });
    await expect(
      updateTicket(ticket.id, { status: "RESOLVED" }, MANAGER_ID),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(
      await prisma.ticketClosureCycle.count({ where: { ticketId: ticket.id } }),
    ).toBe(0);
  });

  it("CLOSED por troca direta de status é recusado", async () => {
    const { ticket } = await concludeExecution();
    await expect(
      updateTicket(ticket.id, { status: "CLOSED" }, MANAGER_ID),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("aceite", () => {
  it("5–7. token válido aceita, fecha com o motivo certo e não aceita de novo", async () => {
    const { ticket, cycle, token } = await concludeExecution();
    const now = new Date(cycle.deadlineAt!.getTime() - 60_000);

    const r = await respondToClosure({ token, action: "ACCEPT", now });
    expect(r.outcome).toBe("ACCEPTED");

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("CLOSED");
    expect(row.closureReason).toBe("REQUESTER_ACCEPTED");
    expect(row.closedAt?.toISOString()).toBe(now.toISOString());
    const c = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: cycle.id },
    });
    expect(c.status).toBe("ACCEPTED");
    expect(c.respondedAt?.toISOString()).toBe(now.toISOString());

    // Replay: o mesmo link nunca age duas vezes.
    expect(
      (await respondToClosure({ token, action: "ACCEPT", now })).outcome,
    ).toBe("ANSWERED");
    expect(
      (
        await respondToClosure({
          token,
          action: "CONTEST",
          reason: "Mudei de ideia",
          now,
        })
      ).outcome,
    ).toBe("ANSWERED");
    expect((await peekClosureToken(token, now)).state).toBe("ANSWERED");
  });

  it("aceite fora do prazo → EXPIRED; nada muda", async () => {
    const { ticket, cycle, token } = await concludeExecution();
    const late = new Date(cycle.deadlineAt!.getTime() + 60_000);
    expect(
      (await respondToClosure({ token, action: "ACCEPT", now: late })).outcome,
    ).toBe("EXPIRED");
    expect(
      (
        await respondToClosure({
          token,
          action: "CONTEST",
          reason: "Contestação tardia",
          now: late,
        })
      ).outcome,
    ).toBe("EXPIRED");
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("RESOLVED");
  });
});

describe("contestação", () => {
  it("8. exige motivo — sem ele o link continua valendo", async () => {
    const { cycle, token } = await concludeExecution();
    const now = new Date(cycle.deadlineAt!.getTime() - 60_000);
    await expect(
      respondToClosure({ token, action: "CONTEST", reason: "  ", now }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect((await peekClosureToken(token, now)).state).toBe("VALID");
  });

  it("9–12, 14. reabre o MESMO chamado, URGENT, SLA de 1 dia útil, financeiro intocado", async () => {
    const { ticket, taskId } = await ticketWithTask({
      billingKind: "BILLABLE",
    });
    await updateTask(
      taskId,
      { status: "DONE", completionReport: "Entregue." },
      SPACE,
    );
    const token = confirmationToken();
    const cycle = await prisma.ticketClosureCycle.findFirstOrThrow({
      where: { ticketId: ticket.id },
    });
    const now = new Date(cycle.deadlineAt!.getTime() - 60_000);

    const r = await respondToClosure({
      token,
      action: "CONTEST",
      reason: "O relatório\r\nnão saiu <script>alert(1)</script>",
      now,
    });
    expect(r.outcome).toBe("CONTESTED");

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.id).toBe(ticket.id);
    expect(row.protocol).toBe(ticket.protocol);
    expect(row.code).toBe(ticket.code);
    expect(row.status).toBe("IN_PROGRESS");
    expect(row.priority).toBe("URGENT");
    expect(row.billingKind).toBe("BILLABLE");
    expect(row.billable).toBe(true);
    expect(row.closedAt).toBeNull();

    const c = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: cycle.id },
    });
    expect(c.status).toBe("CONTESTED");
    expect(c.previousPriority).toBe("LOW");
    expect(c.reopenedAt?.toISOString()).toBe(now.toISOString());
    // CRLF normalizado; HTML guardado como texto (o escape é de quem exibe).
    expect(c.contestReason).toBe(
      "O relatório\nnão saiu <script>alert(1)</script>",
    );
    const esperado = businessDeadline(now, 1, await getTicketCalendar());
    expect(c.reopenSlaDueAt?.toISOString()).toBe(esperado?.toISOString());

    const tipos = (
      await prisma.commercialFlowEvent.findMany({
        where: { ticketId: ticket.id },
        select: { type: true },
      })
    ).map((e) => e.type);
    expect(tipos).toEqual(
      expect.arrayContaining([
        "ticket.requester_contested",
        "ticket.reopened",
        "ticket.priority_changed",
      ]),
    );
  });

  it("13. SLA da reabertura respeita feriado nacional", async () => {
    const { cycle, token } = await concludeExecution();
    await prisma.ticketClosureCycle.update({
      where: { id: cycle.id },
      data: { deadlineAt: FAR_FUTURE },
    });
    // Sex 09/10/2026 15:00 — segunda 12/10 é feriado nacional.
    const now = new Date("2026-10-09T15:00:00-03:00");
    const r = await respondToClosure({
      token,
      action: "CONTEST",
      reason: "Falta ajustar o filtro.",
      now,
    });
    expect(r.outcome).toBe("CONTESTED");
    if (r.outcome !== "CONTESTED") return;
    expect(r.reopenSlaDueAt).not.toBeNull();
    const due = r.reopenSlaDueAt!;
    expect(localDate(due)).not.toBe("2026-10-12");
    expect(due.getTime()).toBeGreaterThan(
      new Date("2026-10-12T23:59:00-03:00").getTime(),
    );
    expect(due.toISOString()).toBe(
      businessDeadline(now, 1, await getTicketCalendar())?.toISOString(),
    );
  });

  it("aviso interno: escapado, sem token, com o sino da equipe", async () => {
    const { cycle, token } = await concludeExecution();
    const now = new Date(cycle.deadlineAt!.getTime() - 60_000);
    await respondToClosure({
      token,
      action: "CONTEST",
      reason: "Não funcionou <img src=x onerror=alert(1)>",
      now,
    });
    sendEmailMock.mockClear();
    await notifyClosureContested(cycle.id, { now });
    const internal = sendEmailMock.mock.calls.find(([a]) =>
      String(a.subject).includes("Contestação recebida"),
    );
    expect(internal).toBeDefined();
    const html = String(internal![0].html);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain(token);
  });
});

describe("decisão do gestor", () => {
  it("15. encerrar exige justificativa; com ela fecha como MANAGER_DECISION", async () => {
    const { ticket, cycle } = await concludeExecution();
    await expect(
      decideClosureAsManager({
        ticketId: ticket.id,
        space: SPACE,
        decision: "CLOSE",
        justification: "",
        actorId: MANAGER_ID,
      }),
    ).rejects.toBeInstanceOf(BadRequestError);

    const r = await decideClosureAsManager({
      ticketId: ticket.id,
      space: SPACE,
      decision: "CLOSE",
      justification: "Cliente confirmou por telefone.",
      actorId: MANAGER_ID,
    });
    expect(r.outcome).toBe("CLOSED");
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("CLOSED");
    expect(row.closureReason).toBe("MANAGER_DECISION");
    const c = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: cycle.id },
    });
    expect(c.status).toBe("MANAGER_CLOSED");
    expect(c.managerDecision).toBe("CLOSE");
    expect(c.managerDecisionById).toBe(MANAGER_ID);
    expect(c.managerJustification).toBe("Cliente confirmou por telefone.");
  });

  it("confirmar reabertura preserva o motivo da contestação", async () => {
    const { ticket, cycle, token } = await concludeExecution();
    const now = new Date(cycle.deadlineAt!.getTime() - 60_000);
    await respondToClosure({
      token,
      action: "CONTEST",
      reason: "Ainda com erro no login.",
      now,
    });
    const r = await decideClosureAsManager({
      ticketId: ticket.id,
      space: SPACE,
      decision: "CONFIRM_REOPEN",
      actorId: MANAGER_ID,
    });
    expect(r.outcome).toBe("REOPEN_CONFIRMED");
    const c = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: cycle.id },
    });
    expect(c.status).toBe("CONTESTED");
    expect(c.contestReason).toBe("Ainda com erro no login.");
    expect(c.managerDecision).toBe("CONFIRM_REOPEN");
    // Decidir de novo não passa.
    await expect(
      decideClosureAsManager({
        ticketId: ticket.id,
        space: SPACE,
        decision: "CONFIRM_REOPEN",
        actorId: MANAGER_ID,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("22. espaço errado não enxerga o chamado (IDOR por id)", async () => {
    const { ticket } = await concludeExecution();
    await expect(
      decideClosureAsManager({
        ticketId: ticket.id,
        space: "marketing",
        decision: "CLOSE",
        justification: "Tentativa de outro espaço.",
        actorId: MANAGER_ID,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("RESOLVED");
  });
});

describe("encerramento automático", () => {
  it("16–17. prazo vencido fecha como NO_REQUESTER_RESPONSE — nunca como aceite", async () => {
    const { ticket, cycle, token } = await concludeExecution();
    const after = new Date(cycle.deadlineAt!.getTime() + 60_000);
    expect(await listAutoCloseCandidates(after, 5000)).toContain(cycle.id);

    const r = await autoCloseCycle(cycle.id, after);
    expect(r.closed).toBe(true);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("CLOSED");
    expect(row.closureReason).toBe("NO_REQUESTER_RESPONSE");
    const c = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: cycle.id },
    });
    expect(c.status).toBe("AUTO_CLOSED");
    expect(c.respondedAt).toBeNull();

    // Link de confirmação depois do encerramento.
    expect(
      (await respondToClosure({ token, action: "ACCEPT", now: after })).outcome,
    ).toBe("CLOSED");

    sendEmailMock.mockClear();
    await sendClosureCompletedEmail(cycle.id, { now: after });
    const arg = sendEmailMock.mock.calls[0][0];
    expect(arg.html).toContain(AUTO_CLOSE_SENTENCE);
    expect(arg.html).not.toContain("Obrigado por confirmar");
    expect(arg.cc).toBeUndefined();
  });

  it("18. workers concorrentes fecham UMA vez", async () => {
    const { ticket, cycle } = await concludeExecution();
    const after = new Date(cycle.deadlineAt!.getTime() + 60_000);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => autoCloseCycle(cycle.id, after)),
    );
    expect(results.filter((r) => r.closed)).toHaveLength(1);
    expect(
      await prisma.commercialFlowEvent.count({
        where: { ticketId: ticket.id, type: "ticket.auto_closed" },
      }),
    ).toBe(1);
  });

  it("a varredura existente (cron da fila) fecha e avisa uma vez, mesmo em paralelo", async () => {
    const { ticket, cycle } = await concludeExecution();
    await prisma.ticketClosureCycle.update({
      where: { id: cycle.id },
      data: { deadlineAt: new Date(Date.now() - 60_000) },
    });
    sendEmailMock.mockClear();
    const results = await Promise.all([
      runTicketQueueSweep({ budgetMs: 120_000 }),
      runTicketQueueSweep({ budgetMs: 120_000 }),
    ]);
    expect(
      results.reduce((a, r) => a + r.autoClosed, 0),
    ).toBeGreaterThanOrEqual(1);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("CLOSED");
    expect(row.closureReason).toBe("NO_REQUESTER_RESPONSE");
    expect(
      await prisma.commercialFlowEvent.count({
        where: { ticketId: ticket.id, type: "ticket.auto_closed" },
      }),
    ).toBe(1);
    const avisos = sendEmailMock.mock.calls.filter(
      ([a]) => a.to === ticket.requesterEmail,
    );
    expect(avisos).toHaveLength(1);
    expect(String(avisos[0][0].html)).toContain(AUTO_CLOSE_SENTENCE);
  });
});

describe("vários ciclos", () => {
  it("19–20. novo ciclo: token antigo não age; o novo encerra; protocolo único", async () => {
    const { ticket, cycle, token: token1 } = await concludeExecution();
    const now = new Date(cycle.deadlineAt!.getTime() - 60_000);
    await respondToClosure({
      token: token1,
      action: "CONTEST",
      reason: "Faltou o relatório mensal.",
      now,
    });

    sendEmailMock.mockClear();
    await updateTicket(ticket.id, { status: "RESOLVED" }, MANAGER_ID);
    const token2 = confirmationToken();
    expect(token2).not.toBe(token1);
    const cycle2 = await prisma.ticketClosureCycle.findFirstOrThrow({
      where: { ticketId: ticket.id, status: "AWAITING_REQUESTER" },
    });
    expect(cycle2.cycle).toBe(2);

    const now2 = new Date(cycle2.deadlineAt!.getTime() - 60_000);
    expect(
      (await respondToClosure({ token: token1, action: "ACCEPT", now: now2 }))
        .outcome,
    ).toBe("ANSWERED");
    expect(
      (await respondToClosure({ token: token2, action: "ACCEPT", now: now2 }))
        .outcome,
    ).toBe("ACCEPTED");

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("CLOSED");
    expect(row.protocol).toBe(ticket.protocol);
    const cycles = await prisma.ticketClosureCycle.findMany({
      where: { ticketId: ticket.id },
      orderBy: { cycle: "asc" },
    });
    expect(cycles.map((c) => c.status)).toEqual(["CONTESTED", "ACCEPTED"]);
  });

  it("equipe reabre antes da resposta: link do ciclo vira SUPERSEDED e não é reemitido", async () => {
    const { ticket, cycle, token } = await concludeExecution();
    await createAdditionalTicketTask(ticket.id);
    const extra = await prisma.task.findMany({
      where: { ticketId: ticket.id, id: { notIn: taskIds } },
    });
    taskIds.push(...extra.map((t) => t.id));

    const c = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: cycle.id },
    });
    expect(c.status).toBe("SUPERSEDED");
    const now = new Date(cycle.deadlineAt!.getTime() - 60_000);
    expect(
      (await respondToClosure({ token, action: "ACCEPT", now })).outcome,
    ).toBe("SUPERSEDED");
    expect(
      await issueTicketActionToken(
        { kind: "ticket_closure", cycleId: cycle.id },
        now,
      ),
    ).toBeNull();
  });
});

describe("avaliação", () => {
  it("21. avaliação não reabre nem mexe no encerramento; uma por ciclo", async () => {
    const { ticket, cycle, token } = await concludeExecution();
    const now = new Date(cycle.deadlineAt!.getTime() - 60_000);
    await respondToClosure({ token, action: "ACCEPT", now });
    sendEmailMock.mockClear();
    await sendClosureCompletedEmail(cycle.id, { now });
    const fb = feedbackToken();
    const before = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });

    const r = await submitFeedback({
      token: fb,
      rating: 5,
      comment: "Ótimo <b>atendimento</b>\r\n",
      now,
    });
    expect(r.outcome).toBe("SAVED");
    const after = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(after.status).toBe("CLOSED");
    expect(after.closedAt?.toISOString()).toBe(before.closedAt?.toISOString());
    expect(after.closureReason).toBe(before.closureReason);
    expect(after.priority).toBe(before.priority);
    expect(after.billingKind).toBe(before.billingKind);

    const c = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: cycle.id },
    });
    expect(c.feedbackRating).toBe(5);
    expect(c.feedbackComment).toBe("Ótimo <b>atendimento</b>");
    expect(c.feedbackTokenHash).toBe(hashApprovalToken(fb));

    expect((await submitFeedback({ token: fb, rating: 1, now })).outcome).toBe(
      "ALREADY_SENT",
    );
  });

  it("chamado reaberto depois do encerramento: link de avaliação indisponível", async () => {
    const { ticket, cycle, token } = await concludeExecution();
    const now = new Date(cycle.deadlineAt!.getTime() - 60_000);
    await respondToClosure({ token, action: "ACCEPT", now });
    await sendClosureCompletedEmail(cycle.id, { now });
    const fb = feedbackToken();
    await updateTicket(ticket.id, { status: "IN_PROGRESS" }, MANAGER_ID);
    const reopened = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(reopened.closedAt).toBeNull();
    expect(reopened.closureReason).toBeNull();
    expect((await submitFeedback({ token: fb, rating: 4, now })).outcome).toBe(
      "UNAVAILABLE",
    );
  });
});

describe("segurança", () => {
  it("23. outro tenant: token e decisão do gestor não alcançam o chamado", async () => {
    const ticket = await newTicket({ tenantId: OTHER_TENANT });
    const token = "f".repeat(64);
    await prisma.ticket.update({
      where: { id: ticket.id },
      data: { status: "RESOLVED" },
    });
    const foreign = await prisma.ticketClosureCycle.create({
      data: {
        tenantId: OTHER_TENANT,
        space: SPACE,
        ticketId: ticket.id,
        cycle: 1,
        reportSnapshot: [],
        tokenHash: hashApprovalToken(token),
        deliveredAt: new Date(),
        deadlineAt: FAR_FUTURE,
      },
    });
    expect((await peekClosureToken(token)).state).toBe("NOT_FOUND");
    expect((await respondToClosure({ token, action: "ACCEPT" })).outcome).toBe(
      "NOT_FOUND",
    );
    await expect(
      decideClosureAsManager({
        ticketId: ticket.id,
        space: SPACE,
        decision: "CLOSE",
        justification: "Tentativa cross-tenant.",
        actorId: MANAGER_ID,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await listAutoCloseCandidates(FAR_FUTURE, 5000)).not.toContain(
      foreign.id,
    );
    expect(await autoCloseCycle(foreign.id, FAR_FUTURE)).toEqual({
      closed: false,
    });
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("RESOLVED");
  });

  it("token de um solicitante só age no próprio ciclo; token inventado não age", async () => {
    const a = await concludeExecution();
    const b = await concludeExecution();
    const now = new Date(
      Math.min(a.cycle.deadlineAt!.getTime(), b.cycle.deadlineAt!.getTime()) -
        60_000,
    );
    await respondToClosure({ token: a.token, action: "ACCEPT", now });
    const rowB = await prisma.ticket.findUniqueOrThrow({
      where: { id: b.ticket.id },
    });
    expect(rowB.status).toBe("RESOLVED");
    expect(
      (await respondToClosure({ token: "0".repeat(64), action: "ACCEPT", now }))
        .outcome,
    ).toBe("NOT_FOUND");
    expect(
      (await respondToClosure({ token: "curto", action: "ACCEPT", now }))
        .outcome,
    ).toBe("NOT_FOUND");
  });

  it("token só em hash: nem o ciclo, nem a fila, nem a trilha guardam o token cru", async () => {
    const { ticket, cycle, token } = await concludeExecution();
    const c = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: cycle.id },
    });
    expect(JSON.stringify(c)).not.toContain(token);
    const queue = await prisma.emailDeliveryQueue.findMany({
      where: { ticketId: ticket.id },
    });
    expect(queue.length).toBeGreaterThan(0);
    expect(JSON.stringify(queue)).not.toContain(token);
    const events = await prisma.commercialFlowEvent.findMany({
      where: { ticketId: ticket.id },
    });
    expect(JSON.stringify(events)).not.toContain(token);
    expect(JSON.stringify(events)).not.toContain(ticket.requesterEmail);
  });

  it("concorrência: aceite e contestação simultâneos produzem UMA resposta", async () => {
    const { ticket, cycle, token } = await concludeExecution();
    const now = new Date(cycle.deadlineAt!.getTime() - 60_000);
    const results = await Promise.all([
      respondToClosure({ token, action: "ACCEPT", now }),
      respondToClosure({
        token,
        action: "CONTEST",
        reason: "Contestação concorrente.",
        now,
      }),
      respondToClosure({ token, action: "ACCEPT", now }),
      respondToClosure({
        token,
        action: "CONTEST",
        reason: "Outra contestação.",
        now,
      }),
    ]);
    const vencedores = results.filter(
      (r) => r.outcome === "ACCEPTED" || r.outcome === "CONTESTED",
    );
    expect(vencedores).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "ANSWERED")).toHaveLength(3);
    const answered = await prisma.commercialFlowEvent.count({
      where: {
        ticketId: ticket.id,
        type: {
          in: ["ticket.requester_accepted", "ticket.requester_contested"],
        },
      },
    });
    expect(answered).toBe(1);
  });

  it("24. falha de SMTP nunca reverte o estado", async () => {
    sendEmailMock.mockResolvedValue({ success: false, error: "smtp down" });
    const { ticket, taskId } = await ticketWithTask();
    await updateTask(
      taskId,
      { status: "DONE", completionReport: "Feito com SMTP fora." },
      SPACE,
    );
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("RESOLVED");
    const cycle = await prisma.ticketClosureCycle.findFirstOrThrow({
      where: { ticketId: ticket.id },
    });
    expect(cycle.status).toBe("AWAITING_REQUESTER");
    expect(cycle.deliveredAt).toBeNull();

    const closed = await decideClosureAsManager({
      ticketId: ticket.id,
      space: SPACE,
      decision: "CLOSE",
      justification: "Encerrado apesar do SMTP.",
      actorId: MANAGER_ID,
    });
    await sendClosureCompletedEmail(closed.cycleId);
    const after = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(after.status).toBe("CLOSED");
  });

  it("25. nenhum SMTP real; logs sem token nem e-mail do solicitante", async () => {
    expect(vi.isMockFunction(sendEmail)).toBe(true);
    const out: string[] = [];
    const spies = (["info", "warn", "error", "log"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        out.push(args.map((a) => JSON.stringify(a) ?? String(a)).join(" "));
      }),
    );
    try {
      sendEmailMock.mockResolvedValue({ success: false, error: "smtp down" });
      const { ticket, cycle, token } = await concludeExecutionWithIssuedToken();
      const now = new Date(cycle.deadlineAt!.getTime() - 60_000);
      await respondToClosure({
        token,
        action: "CONTEST",
        reason: "Motivo com dado qualquer.",
        now,
      });
      await notifyClosureContested(cycle.id, { now });
      const logs = out.join("\n");
      expect(logs).not.toContain(token);
      expect(logs).not.toContain(ticket.requesterEmail);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

/** Como `concludeExecution`, mas com o SMTP falhando: o token é emitido e
 *  lido direto do HTML que a fila tentou enviar. */
async function concludeExecutionWithIssuedToken() {
  const { ticket, taskId } = await ticketWithTask();
  await updateTask(
    taskId,
    { status: "DONE", completionReport: "Parecer." },
    SPACE,
  );
  const cycle = await prisma.ticketClosureCycle.findFirstOrThrow({
    where: { ticketId: ticket.id },
  });
  // Mesmo com falha, a tentativa carregou um token (o último emitido vale).
  const token = confirmationToken();
  await prisma.ticketClosureCycle.update({
    where: { id: cycle.id },
    data: { deliveredAt: new Date(), deadlineAt: FAR_FUTURE },
  });
  return {
    ticket,
    cycle: { ...cycle, deadlineAt: FAR_FUTURE },
    token,
  };
}
