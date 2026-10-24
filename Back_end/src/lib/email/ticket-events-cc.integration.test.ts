/**
 * Etapa 4 — CC por Space nos eventos AVAILABLE de Tickets (sem SMTP real).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return { ...actual, logWarn: vi.fn().mockResolvedValue(undefined) };
});

import { randomUUID } from "crypto";
import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import {
  clearSpaceEmailEventConfig,
  saveSpaceEmailEventConfig,
} from "@backend/lib/email/space-event-config";
import {
  addBusinessDays,
  type BusinessWindow,
} from "@backend/lib/tickets/business-calendar";
import {
  deliverExecutionStartedEmail,
  deliverQueueEnteredEmail,
} from "@backend/lib/tickets/queue-email";

const TENANT = "leadforge";
const SPACE = "myfamily";
const OTHER = "marketing";
const CC1 = "gestor.cc@empresa.test";
const CC2 = "ti.cc@empresa.test";
const USER = "stage4-cc-user";

const JANELA: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

const ticketIds: string[] = [];
const taskIds: string[] = [];

const CC_EVENT_KEYS = [
  "ticket.queue_entered",
  "ticket.execution_started",
  "ticket.approval_requester_copy",
  "ticket.decision_approved",
  "ticket.decision_rejected",
  "ticket.decision_deferred",
  "ticket.priority_changed",
] as const;

async function chamadoNaFila(space = SPACE) {
  const number =
    Math.floor(Date.now() % 900_000_000) +
    Math.floor(Math.random() * 100_000) +
    100_000_000;
  const enteredAt = new Date(Date.now() - 5 * 60_000);
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space,
      number,
      code: `CCQ-${number}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      status: "OPEN",
      priority: "MEDIUM",
      triageState: "READY",
      billingKind: "NON_BILLABLE_OTHER",
      triagedAt: new Date(),
      estimatedMinutes: 60,
      queueEnteredAt: enteredAt,
      slaClass: "STANDARD",
      slaStartDueAt: addBusinessDays(enteredAt, 3, JANELA, []),
      slaStartTargetMinutes: 1000,
    },
  });
  ticketIds.push(ticket.id);
  return ticket;
}

beforeEach(async () => {
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true });
  await prisma.tenant.upsert({
    where: { id: TENANT },
    create: { id: TENANT, slug: TENANT, name: TENANT },
    update: {},
  });
  await prisma.companyInfo.upsert({
    where: { tenantId: TENANT },
    create: { tenantId: TENANT, ...JANELA },
    update: { ...JANELA },
  });
  await prisma.ticketQueueSettings.upsert({
    where: { tenantId: TENANT },
    create: {
      tenantId: TENANT,
      slaUrgentBusinessDays: 1,
      slaStandardBusinessDays: 3,
      queueParallelism: 1,
    },
    update: { queueParallelism: 1 },
  });
  await prisma.spaceEmailEventConfig.deleteMany({
    where: {
      tenantId: TENANT,
      eventKey: {
        in: [
          ...CC_EVENT_KEYS,
          "ticket.approval_requested",
          "ticket.approval_escalated",
        ],
      },
    },
  });
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  if (t.length) {
    await prisma.ticketEmailAttempt.deleteMany({
      where: { delivery: { ticketId: { in: t } } },
    });
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) await prisma.task.deleteMany({ where: { id: { in: k } } });
  await prisma.spaceEmailEventConfig.deleteMany({
    where: {
      tenantId: TENANT,
      eventKey: {
        in: [
          ...CC_EVENT_KEYS,
          "ticket.approval_requested",
          "ticket.approval_escalated",
        ],
      },
    },
  });
});

describe("resolveEmailDispatch — Etapa 4", () => {
  it("sem config → cc vazio para cada evento integrado", async () => {
    for (const eventKey of CC_EVENT_KEYS) {
      const { cc } = await resolveEmailDispatch({
        eventKey,
        tenantId: TENANT,
        space: SPACE,
        to: "solicitante@x.test",
      });
      expect(cc).toEqual([]);
    }
  });

  it("1 e 2 CCs; TO preservado na dedupe; outro Space/tenant ignorados", async () => {
    await saveSpaceEmailEventConfig(
      TENANT,
      SPACE,
      "ticket.queue_entered",
      { ccEmails: [CC1, CC2] },
      USER,
    );
    await saveSpaceEmailEventConfig(
      TENANT,
      OTHER,
      "ticket.queue_entered",
      { ccEmails: ["outro-space@x.test"] },
      USER,
    );
    await prisma.spaceEmailEventConfig.deleteMany({
      where: { tenantId: "outro-tenant", eventKey: "ticket.queue_entered" },
    });
    await prisma.spaceEmailEventConfig.create({
      data: {
        tenantId: "outro-tenant",
        space: SPACE,
        eventKey: "ticket.queue_entered",
        ccEmails: ["outro-tenant@x.test"],
        updatedById: USER,
      },
    });

    const hit = await resolveEmailDispatch({
      eventKey: "ticket.queue_entered",
      tenantId: TENANT,
      space: SPACE,
      to: "solicitante@x.test",
    });
    expect(hit.cc).toEqual([CC1, CC2]);
    expect(hit.senderProfile).toBe("UPDATES");

    const dedupe = await resolveEmailDispatch({
      eventKey: "ticket.queue_entered",
      tenantId: TENANT,
      space: SPACE,
      to: CC1,
    });
    expect(dedupe.cc).toEqual([CC2]);
    expect(dedupe.senderProfile).toBe("UPDATES");

    const otherSpace = await resolveEmailDispatch({
      eventKey: "ticket.queue_entered",
      tenantId: TENANT,
      space: OTHER,
      to: "solicitante@x.test",
    });
    expect(otherSpace.cc).toEqual(["outro-space@x.test"]);

    const wrongTenant = await resolveEmailDispatch({
      eventKey: "ticket.queue_entered",
      tenantId: "outro-tenant",
      space: SPACE,
      to: "solicitante@x.test",
    });
    expect(wrongTenant.cc).toEqual(["outro-tenant@x.test"]);

    // Limpa linha de outro tenant criada neste teste.
    await prisma.spaceEmailEventConfig.deleteMany({
      where: { tenantId: "outro-tenant", eventKey: "ticket.queue_entered" },
    });
  });

  it("approval_requested / escalated nunca devolvem CC mesmo com linha no banco", async () => {
    // Grava direto (API recusaria) para provar defesa do resolver.
    await prisma.spaceEmailEventConfig.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        eventKey: "ticket.approval_requested",
        ccEmails: [CC1],
        updatedById: USER,
      },
    });
    await prisma.spaceEmailEventConfig.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        eventKey: "ticket.approval_escalated",
        ccEmails: [CC2],
        updatedById: USER,
      },
    });

    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.approval_requested",
          tenantId: TENANT,
          space: SPACE,
          to: "aprovador@x.test",
        })
      ).cc,
    ).toEqual([]);
    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.approval_requested",
          tenantId: TENANT,
          space: SPACE,
          to: "aprovador@x.test",
        })
      ).senderProfile,
    ).toBe("SUPPORT");
    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.approval_escalated",
          tenantId: TENANT,
          space: SPACE,
          to: "aprovador2@x.test",
        })
      ).cc,
    ).toEqual([]);
    expect(
      (
        await resolveEmailDispatch({
          eventKey: "ticket.approval_escalated",
          tenantId: TENANT,
          space: SPACE,
          to: "aprovador2@x.test",
        })
      ).senderProfile,
    ).toBe("SUPPORT");
  });

  it("cada eventKey de decisão/cópia/prioridade lê a própria config", async () => {
    for (const eventKey of [
      "ticket.approval_requester_copy",
      "ticket.decision_approved",
      "ticket.decision_rejected",
      "ticket.decision_deferred",
      "ticket.priority_changed",
    ] as const) {
      await saveSpaceEmailEventConfig(
        TENANT,
        SPACE,
        eventKey,
        { ccEmails: [`${eventKey.replace(/\./g, "-")}@x.test`] },
        USER,
      );
    }
    for (const eventKey of [
      "ticket.approval_requester_copy",
      "ticket.decision_approved",
      "ticket.decision_rejected",
      "ticket.decision_deferred",
      "ticket.priority_changed",
    ] as const) {
      const { cc } = await resolveEmailDispatch({
        eventKey,
        tenantId: TENANT,
        space: SPACE,
        to: "solicitante@x.test",
      });
      expect(cc).toEqual([`${eventKey.replace(/\./g, "-")}@x.test`]);
    }
  });
});

describe("deliverQueueEnteredEmail + CC", () => {
  it("sem config: sendEmail sem cc; TO = solicitante", async () => {
    const ticket = await chamadoNaFila();
    const result = await deliverQueueEnteredEmail(ticket.id);
    expect(result.outcome).toBe("SENT");
    const call = vi.mocked(sendEmail).mock.calls[0][0];
    expect(call.to).toBe(ticket.requesterEmail);
    expect(call.cc).toBeUndefined();
    expect(call.senderProfile).toBe("UPDATES");
  });

  it("com 2 CCs no Space: sendEmail recebe cc; outro Space ignorado", async () => {
    await saveSpaceEmailEventConfig(
      TENANT,
      SPACE,
      "ticket.queue_entered",
      { ccEmails: [CC1, CC2] },
      USER,
    );
    await saveSpaceEmailEventConfig(
      TENANT,
      OTHER,
      "ticket.queue_entered",
      { ccEmails: ["ignorar@x.test"] },
      USER,
    );

    const ticket = await chamadoNaFila(SPACE);
    await deliverQueueEnteredEmail(ticket.id);

    const call = vi.mocked(sendEmail).mock.calls[0][0];
    expect(call.to).toBe(ticket.requesterEmail);
    expect(call.cc).toEqual([CC1, CC2]);
    expect(call.senderProfile).toBe("UPDATES");
    expect(String(call.html)).not.toMatch(/aprovacao\?t=/i);
  });

  it("falha SMTP mantém FAILED e não muda idempotência", async () => {
    await saveSpaceEmailEventConfig(
      TENANT,
      SPACE,
      "ticket.queue_entered",
      { ccEmails: [CC1] },
      USER,
    );
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "550 mailbox not found",
    });
    const ticket = await chamadoNaFila();
    const first = await deliverQueueEnteredEmail(ticket.id);
    expect(first.outcome).toBe("FAILED");
    expect(vi.mocked(sendEmail).mock.calls[0][0].cc).toEqual([CC1]);

    vi.mocked(sendEmail).mockResolvedValue({ success: true });
    const second = await deliverQueueEnteredEmail(ticket.id);
    // Após FAILED pode retentar — não ALREADY_SENT.
    expect(["SENT", "FAILED", "IN_PROGRESS"]).toContain(second.outcome);
  });

  it("restoreDefault volta ao envio sem cc", async () => {
    await saveSpaceEmailEventConfig(
      TENANT,
      SPACE,
      "ticket.queue_entered",
      { ccEmails: [CC1] },
      USER,
    );
    await clearSpaceEmailEventConfig(TENANT, SPACE, "ticket.queue_entered");
    const ticket = await chamadoNaFila();
    await deliverQueueEnteredEmail(ticket.id);
    expect(vi.mocked(sendEmail).mock.calls[0][0].cc).toBeUndefined();
  });
});

describe("deliverExecutionStartedEmail + CC", () => {
  it("aplica CC do eventKey execution_started", async () => {
    await saveSpaceEmailEventConfig(
      TENANT,
      SPACE,
      "ticket.execution_started",
      { ccEmails: [CC1] },
      USER,
    );
    const ticket = await chamadoNaFila();
    const task = await prisma.task.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: "Execução CC",
        status: "IN_PROGRESS",
        startedAt: new Date(),
        ticketId: ticket.id,
      },
    });
    taskIds.push(task.id);
    await prisma.ticket.update({
      where: { id: ticket.id },
      data: { taskId: task.id },
    });

    const result = await deliverExecutionStartedEmail(ticket.id);
    expect(result.outcome).toBe("SENT");
    const call = vi.mocked(sendEmail).mock.calls[0][0];
    expect(call.to).toBe(ticket.requesterEmail);
    expect(call.cc).toEqual([CC1]);
    expect(call.senderProfile).toBe("UPDATES");
  });
});
