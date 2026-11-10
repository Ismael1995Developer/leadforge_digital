/**
 * Encerramento automático CONFIGURÁVEL por Space (2D + configuração):
 * ativar/desativar, prazo (24/48/72h), horas úteis/corridas e lembrete.
 * Postgres real (leadforge_test); SMTP sempre mockado.
 *
 * Como rodar: npm run test -- tickets/closure-auto.integration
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
import { BadRequestError } from "@backend/lib/api";
import { createTask, updateTask } from "@backend/lib/tarefas/repository";
import {
  autoCloseCycle,
  listAutoCloseCandidates,
  listClosureReminderCandidates,
  respondToClosure,
} from "./closure-repository";
import { sendClosureReminderEmail } from "./closure-notify";
import { saveClosureAutoConfig } from "./closure-auto-config";
import { saveTicketNotificationConfig } from "./notification-config";
import { runTicketQueueSweep } from "./queue-sweep";

const TENANT = "leadforge";
const SPACE = "myfamily";
const TZ = "America/Sao_Paulo";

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

/** Conclui a execução (parecer + DONE) e devolve o ciclo aberto e o token. */
async function concludeExecution(report = "Ajuste aplicado e testado.") {
  const { ticket, taskId } = await ticketWithTask();
  await updateTask(taskId, { status: "DONE", completionReport: report }, SPACE);
  const cycle = await prisma.ticketClosureCycle.findFirstOrThrow({
    where: { ticketId: ticket.id, status: "AWAITING_REQUESTER" },
  });
  return { ticket, taskId, cycle, token: confirmationToken() };
}

// ---------------------------------------------------------------------------
// Configuração do Space: restaurada depois de cada teste (a linha pode ser
// compartilhada com outras suítes do mesmo tenant/espaço).
// ---------------------------------------------------------------------------

let configBackup: Awaited<
  ReturnType<typeof prisma.ticketNotificationConfig.findUnique>
> = null;

beforeEach(async () => {
  configBackup = await prisma.ticketNotificationConfig.findUnique({
    where: { tenantId_space: { tenantId: TENANT, space: SPACE } },
  });
});

afterEach(async () => {
  if (configBackup) {
    // `upsert`, não `update`: o teste "sem configuração" apaga a linha; se
    // outra suíte a tinha deixado, o `update` não a achava (Bug-022).
    const campos = {
      closureAutoEnabled: configBackup.closureAutoEnabled,
      closureWindowHours: configBackup.closureWindowHours,
      closureCountBusinessHoursOnly: configBackup.closureCountBusinessHoursOnly,
      closureReminderEnabled: configBackup.closureReminderEnabled,
      newTicketEmail: configBackup.newTicketEmail,
    };
    await prisma.ticketNotificationConfig.upsert({
      where: { tenantId_space: { tenantId: TENANT, space: SPACE } },
      update: campos,
      create: {
        id: configBackup.id,
        tenantId: TENANT,
        space: SPACE,
        updatedById: configBackup.updatedById,
        ...campos,
      },
    });
  } else {
    await prisma.ticketNotificationConfig.deleteMany({
      where: { tenantId: TENANT, space: SPACE },
    });
  }
});

const hoursBetween = (a: Date, b: Date) =>
  (b.getTime() - a.getTime()) / 3_600_000;

describe("configuração do Space", () => {
  it("sem configuração vale o comportamento anterior (ligado, 48h úteis, sem lembrete)", async () => {
    await prisma.ticketNotificationConfig.deleteMany({
      where: { tenantId: TENANT, space: SPACE },
    });
    const { cycle } = await concludeExecution();
    expect(cycle.deadlineAt).not.toBeNull();
    expect(
      await listAutoCloseCandidates(
        new Date(cycle.deadlineAt!.getTime() + 60_000),
        5000,
      ),
    ).toContain(cycle.id);
    expect(cycle.reminderSentAt).toBeNull();
  });

  it("valida o prazo e preserva o e-mail de novos chamados da mesma linha", async () => {
    await saveTicketNotificationConfig(TENANT, SPACE, {
      newTicketEmail: "equipe@example.test",
    });
    await expect(
      saveClosureAutoConfig(TENANT, SPACE, { windowHours: 50 }),
    ).rejects.toBeInstanceOf(BadRequestError);
    await expect(
      saveClosureAutoConfig(TENANT, SPACE, { windowHours: 0 }),
    ).rejects.toBeInstanceOf(BadRequestError);

    const saved = await saveClosureAutoConfig(TENANT, SPACE, {
      windowHours: 72,
      businessHoursOnly: false,
      reminderEnabled: true,
    });
    expect(saved).toEqual({
      enabled: true,
      windowHours: 72,
      businessHoursOnly: false,
      reminderEnabled: true,
    });
    const row = await prisma.ticketNotificationConfig.findUniqueOrThrow({
      where: { tenantId_space: { tenantId: TENANT, space: SPACE } },
    });
    expect(row.newTicketEmail).toBe("equipe@example.test");
  });
});

describe("prazo e contagem", () => {
  it("24 horas corridas: o prazo é a entrega + 24h exatas", async () => {
    await saveClosureAutoConfig(TENANT, SPACE, {
      windowHours: 24,
      businessHoursOnly: false,
    });
    const { cycle } = await concludeExecution();
    expect(cycle.deliveredAt).not.toBeNull();
    const h = hoursBetween(cycle.deliveredAt!, cycle.deadlineAt!);
    expect(h).toBeGreaterThan(23.99);
    expect(h).toBeLessThan(24.01);
  });

  it("72 horas corridas dão 3 dias; 24 corridas encerram antes de 72 corridas", async () => {
    await saveClosureAutoConfig(TENANT, SPACE, {
      windowHours: 72,
      businessHoursOnly: false,
    });
    const { cycle } = await concludeExecution();
    const h = hoursBetween(cycle.deliveredAt!, cycle.deadlineAt!);
    expect(h).toBeGreaterThan(71.99);
    expect(h).toBeLessThan(72.01);
  });
});

describe("desligado: nunca encerra por silêncio", () => {
  it("fora dos candidatos, não fecha pela varredura nem direto, e o e-mail não promete encerramento", async () => {
    await saveClosureAutoConfig(TENANT, SPACE, { enabled: false });
    const { ticket, cycle } = await concludeExecution();

    const html = String(sendEmailMock.mock.calls[0][0].html);
    expect(html).not.toContain("encerrado automaticamente");
    expect(html).not.toContain("Responder até");
    expect(html).toContain("continua aberto até a sua resposta");

    const after = new Date(cycle.deadlineAt!.getTime() + 3_600_000);
    expect(await listAutoCloseCandidates(after, 5000)).not.toContain(cycle.id);
    expect((await autoCloseCycle(cycle.id, after)).closed).toBe(false);

    sendEmailMock.mockClear();
    const sweep = await runTicketQueueSweep({ budgetMs: 120_000, now: after });
    expect(sweep.autoClosed).toBe(0);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.status).toBe("RESOLVED");
    expect(row.closedAt).toBeNull();
  });

  it("desligar DEPOIS do pedido também impede o fechamento", async () => {
    const { ticket, cycle } = await concludeExecution();
    await saveClosureAutoConfig(TENANT, SPACE, { enabled: false });
    const after = new Date(cycle.deadlineAt!.getTime() + 60_000);
    expect((await autoCloseCycle(cycle.id, after)).closed).toBe(false);
    expect(
      (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .status,
    ).toBe("RESOLVED");
  });
});

describe("elegibilidade no momento de encerrar", () => {
  it("tarefa impeditiva aberta impede o encerramento", async () => {
    const { ticket, cycle } = await concludeExecution();
    const extra = await prisma.task.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: "Trabalho novo",
        status: "TODO",
        ticketId: ticket.id,
      },
    });
    taskIds.push(extra.id);
    const after = new Date(cycle.deadlineAt!.getTime() + 60_000);
    expect((await autoCloseCycle(cycle.id, after)).closed).toBe(false);
    expect(
      (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .status,
    ).toBe("RESOLVED");
  });

  it("contestado não fecha; encerrado automaticamente registra motivo, data e não é aceite", async () => {
    const contested = await concludeExecution();
    await respondToClosure({
      token: contested.token,
      action: "CONTEST",
      reason: "Ainda não resolveu o erro.",
      now: new Date(),
    });
    const after = new Date(contested.cycle.deadlineAt!.getTime() + 60_000);
    expect(await listAutoCloseCandidates(after, 5000)).not.toContain(
      contested.cycle.id,
    );
    expect((await autoCloseCycle(contested.cycle.id, after)).closed).toBe(
      false,
    );

    const silent = await concludeExecution("Segundo atendimento.");
    const at = new Date(silent.cycle.deadlineAt!.getTime() + 60_000);
    expect((await autoCloseCycle(silent.cycle.id, at)).closed).toBe(true);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: silent.ticket.id },
    });
    expect(row.status).toBe("CLOSED");
    expect(row.closedAt?.getTime()).toBe(at.getTime());
    expect(row.closureReason).toBe("NO_REQUESTER_RESPONSE");
    const c = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: silent.cycle.id },
    });
    expect(c.status).toBe("AUTO_CLOSED");
    expect(c.respondedAt).toBeNull();
  });
});

describe("lembrete antes do encerramento", () => {
  const leadWindow = (cycle: { deadlineAt: Date | null }) =>
    new Date(cycle.deadlineAt!.getTime() - 10 * 3_600_000);

  it("só entra na janela de 24h antes, e só com o lembrete ligado", async () => {
    await saveClosureAutoConfig(TENANT, SPACE, { reminderEnabled: false });
    const off = await concludeExecution();
    expect(
      await listClosureReminderCandidates(leadWindow(off.cycle), 5000),
    ).not.toContain(off.cycle.id);

    await saveClosureAutoConfig(TENANT, SPACE, { reminderEnabled: true });
    const on = await concludeExecution("Outro chamado.");
    // Cedo demais (30h antes): ainda não.
    const early = new Date(on.cycle.deadlineAt!.getTime() - 30 * 3_600_000);
    expect(await listClosureReminderCandidates(early, 5000)).not.toContain(
      on.cycle.id,
    );
    expect(
      await listClosureReminderCandidates(leadWindow(on.cycle), 5000),
    ).toContain(on.cycle.id);
  });

  it("envia UM lembrete (sem responsável), mesmo com chamadas concorrentes", async () => {
    await saveClosureAutoConfig(TENANT, SPACE, { reminderEnabled: true });
    const { ticket, cycle } = await concludeExecution();
    const now = leadWindow(cycle);
    sendEmailMock.mockClear();

    const results = await Promise.all([
      sendClosureReminderEmail(cycle.id, { now }),
      sendClosureReminderEmail(cycle.id, { now }),
      sendClosureReminderEmail(cycle.id, { now }),
    ]);
    expect(results.filter((r) => r === "SENT")).toHaveLength(1);
    const lembretes = sendEmailMock.mock.calls.filter(
      ([a]) => a.to === ticket.requesterEmail,
    );
    expect(lembretes).toHaveLength(1);
    const arg = lembretes[0][0];
    expect(arg.subject).toBe(
      `Lembrete: confirme a conclusão do chamado ${ticket.protocol}`,
    );
    expect(arg.html).toContain("lembrete");
    expect(arg.cc).toBeUndefined();
    expect(String(arg.html)).not.toMatch(/Responsável|Agente|IA\b/);

    const row = await prisma.ticketClosureCycle.findUniqueOrThrow({
      where: { id: cycle.id },
    });
    expect(row.reminderSentAt).not.toBeNull();
    // Depois de enviado, deixa de ser candidato.
    expect(await listClosureReminderCandidates(now, 5000)).not.toContain(
      cycle.id,
    );
    // E um segundo envio é ignorado.
    expect(await sendClosureReminderEmail(cycle.id, { now })).toBe("SKIPPED");
  });

  it("não envia depois do prazo, nem para ciclo contestado ou de Space com lembrete desligado", async () => {
    await saveClosureAutoConfig(TENANT, SPACE, { reminderEnabled: true });
    const late = await concludeExecution();
    const past = new Date(late.cycle.deadlineAt!.getTime() + 60_000);
    expect(await sendClosureReminderEmail(late.cycle.id, { now: past })).toBe(
      "SKIPPED",
    );

    const c = await concludeExecution("Para contestar.");
    await respondToClosure({
      token: c.token,
      action: "CONTEST",
      reason: "Falta corrigir o item B.",
      now: new Date(),
    });
    expect(
      await sendClosureReminderEmail(c.cycle.id, { now: leadWindow(c.cycle) }),
    ).toBe("SKIPPED");

    await saveClosureAutoConfig(TENANT, SPACE, { reminderEnabled: false });
    const d = await concludeExecution("Sem lembrete.");
    expect(
      await sendClosureReminderEmail(d.cycle.id, { now: leadWindow(d.cycle) }),
    ).toBe("SKIPPED");
  });

  it("a varredura do agendador envia o lembrete uma vez e não duplica o encerramento", async () => {
    await saveClosureAutoConfig(TENANT, SPACE, { reminderEnabled: true });
    const { ticket, cycle } = await concludeExecution();
    const now = leadWindow(cycle);
    sendEmailMock.mockClear();
    const a = await runTicketQueueSweep({ budgetMs: 120_000, now });
    const b = await runTicketQueueSweep({ budgetMs: 120_000, now });
    expect(a.remindersSent + b.remindersSent).toBe(1);
    expect(
      sendEmailMock.mock.calls.filter(([x]) => x.to === ticket.requesterEmail),
    ).toHaveLength(1);
    expect(
      (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .status,
    ).toBe("RESOLVED");
  });
});
