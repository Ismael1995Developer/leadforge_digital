import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    deal: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("./metaCapi", () => ({
  sendMetaCapiStoredEvent: vi.fn(),
}));

import { prisma } from "@/lib/prisma";
import { sendMetaCapiStoredEvent } from "./metaCapi";
import { sendMetaPurchaseForWonDeal } from "./crmPurchase";

const findUnique = prisma.deal.findUnique as unknown as ReturnType<
  typeof vi.fn
>;
const update = prisma.deal.update as unknown as ReturnType<typeof vi.fn>;
const sendStored = sendMetaCapiStoredEvent as unknown as ReturnType<
  typeof vi.fn
>;

function wonSitePackageDeal() {
  return {
    id: "deal-1",
    stage: "WON",
    sitePackageId: "pkg-presence",
    sitePackage: { id: "pkg-presence", name: "LeadForge Presence" },
    estimatedValue: 132,
    wonAt: new Date("2026-08-12T20:00:00.000Z"),
    metadata: {
      pageUrl: "https://leadforgedigital.com.br/crm-whatsapp-ia",
      fbc: "fb.1.1755097408.click-123",
      fbp: "fb.1.1755097408.987654321",
      ip: "203.0.113.10",
      userAgent: "lead-browser",
    },
    client: {
      companyName: "Empresa Teste",
      contactName: "Cliente Teste",
      email: "cliente@empresa.com",
      whatsapp: "(54) 99999-0000",
    },
  };
}

describe("sendMetaPurchaseForWonDeal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    update.mockResolvedValue({});
  });

  it("envia Purchase completo e registra o sucesso no Deal", async () => {
    findUnique.mockResolvedValue(wonSitePackageDeal());
    sendStored.mockResolvedValue("sent");

    await expect(sendMetaPurchaseForWonDeal("deal-1")).resolves.toBe("sent");

    expect(sendStored).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: "Purchase",
        eventId: "crm_purchase_deal-1",
        email: "cliente@empresa.com",
        phone: "(54) 99999-0000",
        fullName: "Cliente Teste",
        fbc: "fb.1.1755097408.click-123",
        fbp: "fb.1.1755097408.987654321",
        clientIpAddress: "203.0.113.10",
        clientUserAgent: "lead-browser",
        customData: expect.objectContaining({
          currency: "BRL",
          value: 132,
          content_name: "LeadForge Presence",
          content_ids: ["pkg-presence"],
          order_id: "deal-1",
        }),
      }),
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "deal-1" },
        data: {
          metadata: expect.objectContaining({
            metaPurchaseEventId: "crm_purchase_deal-1",
            metaPurchaseStatus: "sent",
            metaPurchaseSentAt: expect.any(String),
          }),
        },
      }),
    );
  });

  it("não envia negócios fora dos pacotes do site", async () => {
    findUnique.mockResolvedValue({
      ...wonSitePackageDeal(),
      sitePackageId: null,
      sitePackage: null,
    });

    await expect(sendMetaPurchaseForWonDeal("deal-1")).resolves.toBe("skipped");
    expect(sendStored).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("é idempotente quando o Purchase já foi confirmado", async () => {
    findUnique.mockResolvedValue({
      ...wonSitePackageDeal(),
      metadata: {
        metaPurchaseEventId: "crm_purchase_deal-1",
        metaPurchaseSentAt: "2026-08-12T20:01:00.000Z",
      },
    });

    await expect(sendMetaPurchaseForWonDeal("deal-1")).resolves.toBe("skipped");
    expect(sendStored).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});
