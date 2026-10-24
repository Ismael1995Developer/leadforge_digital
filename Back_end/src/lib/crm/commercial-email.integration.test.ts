import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/spaces/server", () => ({
  getActiveSpaceId: vi.fn(async () => "marketing"),
}));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn(async () => "leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { sendDealCommercialEmail } from "./commercial-email";

const created = {
  deals: [] as string[],
  clients: [] as string[],
  templates: [] as string[],
};

afterEach(async () => {
  if (created.deals.length) {
    await prisma.commercialFlowEvent.deleteMany({
      where: { dealId: { in: created.deals } },
    });
    await prisma.deal.deleteMany({ where: { id: { in: created.deals } } });
  }
  if (created.templates.length) {
    await prisma.messageTemplate.deleteMany({
      where: { id: { in: created.templates } },
    });
  }
  if (created.clients.length) {
    await prisma.clientBrand.deleteMany({
      where: { clientId: { in: created.clients } },
    });
    await prisma.client.deleteMany({ where: { id: { in: created.clients } } });
  }
  created.deals.length = 0;
  created.clients.length = 0;
  created.templates.length = 0;
});

async function fixture(space = "marketing") {
  const client = await prisma.client.create({
    data: {
      tenantId: "leadforge",
      space,
      companyName: `Cliente e-mail ${randomUUID()}`,
    },
  });
  created.clients.push(client.id);
  const deal = await prisma.deal.create({
    data: {
      tenantId: "leadforge",
      space,
      title: "Negócio de teste",
      clientId: client.id,
    },
  });
  created.deals.push(deal.id);
  const template = await prisma.messageTemplate.create({
    data: {
      tenantId: "leadforge",
      space,
      category: "Follow-up",
      title: "Retorno comercial",
      body: "Olá",
      channel: "E-mail",
    },
  });
  created.templates.push(template.id);
  return { client, deal, template };
}

describe("sendDealCommercialEmail", () => {
  it("serializa a chave idempotente, envia uma vez e registra timeline sem PII", async () => {
    const { deal, template } = await fixture();
    const send = vi.fn(async () => ({ success: true, messageId: "fake" }));
    const input = {
      recipient: "destino@exemplo.test",
      subject: "Assunto",
      body: "Mensagem comercial",
      templateId: template.id,
      idempotencyKey: randomUUID(),
    };
    const deps = {
      ensureReady: async () => ({ ready: true as const }),
      send,
    };

    expect(
      await sendDealCommercialEmail(deal.id, input, "user-test", deps),
    ).toEqual({ duplicate: false });
    expect(
      await sendDealCommercialEmail(deal.id, input, "user-test", deps),
    ).toEqual({ duplicate: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: input.recipient,
        subject: input.subject,
        senderProfile: "CONTACT",
      }),
    );
    expect(
      (send.mock.calls[0] as unknown as [{ replyTo?: string }])[0].replyTo,
    ).toBeUndefined();

    const events = await prisma.commercialFlowEvent.findMany({
      where: { dealId: deal.id, type: "deal.email_sent" },
    });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0])).not.toContain(input.recipient);
    const refreshed = await prisma.messageTemplate.findUniqueOrThrow({
      where: { id: template.id },
    });
    expect(refreshed.usageCount).toBe(1);
  });

  it("nega negócio de outro Space antes de tocar no SMTP", async () => {
    const { deal } = await fixture("solar");
    const send = vi.fn(async () => ({ success: true }));
    await expect(
      sendDealCommercialEmail(
        deal.id,
        {
          recipient: "destino@exemplo.test",
          subject: "Assunto",
          body: "Mensagem",
          idempotencyKey: randomUUID(),
        },
        "user-test",
        {
          ensureReady: async () => ({ ready: true as const }),
          send,
        },
      ),
    ).rejects.toThrow("Negócio não encontrado");
    expect(send).not.toHaveBeenCalled();
  });

  it("aplica CC do Space e preserva TO; senderProfile CONTACT", async () => {
    const { deal } = await fixture();
    const recipient = await prisma.emailCopyRecipient.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        name: "Cópia CRM",
        email: `cc-crm-${randomUUID().slice(0, 8)}@mf.test`,
        active: true,
        events: { create: [{ eventKey: "crm.deal_manual" }] },
      },
    });
    const send = vi.fn(async () => ({ success: true, messageId: "fake" }));
    try {
      await sendDealCommercialEmail(
        deal.id,
        {
          recipient: "destino@exemplo.test",
          subject: "Assunto",
          body: "Mensagem",
          idempotencyKey: randomUUID(),
        },
        "user-test",
        {
          ensureReady: async () => ({ ready: true as const }),
          send,
        },
      );
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "destino@exemplo.test",
          senderProfile: "CONTACT",
          cc: [recipient.email],
        }),
      );
    } finally {
      await prisma.emailCopyRecipientEvent.deleteMany({
        where: { recipientId: recipient.id },
      });
      await prisma.emailCopyRecipient.delete({ where: { id: recipient.id } });
    }
  });
});
