import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    deal: {
      updateMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("./metaCapi", () => ({
  sendMetaCapiStoredEvent: vi.fn(),
}));

import { prisma } from "@backend/lib/prisma";
import { sendMetaCapiStoredEvent } from "./metaCapi";
import { sendMetaPurchaseForWonDeal } from "./crmPurchase";

const updateMany = prisma.deal.updateMany as unknown as ReturnType<
  typeof vi.fn
>;
const findUnique = prisma.deal.findUnique as unknown as ReturnType<
  typeof vi.fn
>;
const update = prisma.deal.update as unknown as ReturnType<typeof vi.fn>;
const sendStored = sendMetaCapiStoredEvent as unknown as ReturnType<
  typeof vi.fn
>;

function wonSitePackageDeal(overrides: Record<string, unknown> = {}) {
  return {
    id: "deal-1",
    stage: "WON",
    sitePackageId: "pkg-presence",
    sitePackage: { id: "pkg-presence", name: "LeadForge Presence" },
    estimatedValue: 132,
    wonAt: new Date("2026-08-12T20:00:00.000Z"),
    metadata: {
      marketingConsent: true,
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
    ...overrides,
  };
}

describe("sendMetaPurchaseForWonDeal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    update.mockResolvedValue({});
  });

  it("envia Purchase completo com event_id estável e registra o sucesso no Deal", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    findUnique.mockResolvedValue(wonSitePackageDeal());
    sendStored.mockResolvedValue({ status: "sent" });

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
      true,
    );
    expect(update).toHaveBeenCalledWith({
      where: { id: "deal-1" },
      data: expect.objectContaining({
        metaPurchaseStatus: "SENT",
        metaPurchaseSentAt: expect.any(Date),
      }),
    });
  });

  it("não envia negócios fora dos pacotes do site", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    findUnique.mockResolvedValue(
      wonSitePackageDeal({ sitePackageId: null, sitePackage: null }),
    );

    await expect(sendMetaPurchaseForWonDeal("deal-1")).resolves.toBe("skipped");
    expect(sendStored).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ metaPurchaseStatus: "SKIPPED" }),
      }),
    );
  });

  it("não envia Purchase sem consentimento de Marketing persistido", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    findUnique.mockResolvedValue(
      wonSitePackageDeal({
        metadata: {
          marketingConsent: false,
          pageUrl: "https://leadforgedigital.com.br/crm-whatsapp-ia",
        },
      }),
    );

    await expect(sendMetaPurchaseForWonDeal("deal-1")).resolves.toBe("skipped");
    expect(sendStored).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metaPurchaseStatus: "SKIPPED",
          metaPurchaseLastError: expect.stringContaining(
            "Consentimento de Marketing",
          ),
        }),
      }),
    );
  });

  it("é idempotente quando o Purchase já foi confirmado — não reivindica, não chama a Meta", async () => {
    // Simula a UPDATE atômica não afetando linha nenhuma: o WHERE exige
    // status IN (PENDING, FAILED) [ou SENDING travado], e um Deal SENT não bate.
    updateMany.mockResolvedValue({ count: 0 });

    await expect(sendMetaPurchaseForWonDeal("deal-1")).resolves.toBe("skipped");
    expect(findUnique).not.toHaveBeenCalled();
    expect(sendStored).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("duas requisições concorrentes: só uma reivindica e envia o Purchase", async () => {
    // A primeira chamada reivindica (count: 1); a segunda, rodando "ao mesmo
    // tempo", já não bate mais no WHERE (count: 0) — reproduz o comportamento
    // real de duas UPDATEs concorrentes na mesma linha no Postgres.
    updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    findUnique.mockResolvedValue(wonSitePackageDeal());
    sendStored.mockResolvedValue({ status: "sent" });

    const [first, second] = await Promise.all([
      sendMetaPurchaseForWonDeal("deal-1"),
      sendMetaPurchaseForWonDeal("deal-1"),
    ]);

    const results = [first, second].sort();
    expect(results).toEqual(["sent", "skipped"]);
    expect(sendStored).toHaveBeenCalledTimes(1);
  });

  it("falha da Meta não desfaz o WON — só marca FAILED com erro sanitizado, nunca toca stage/wonAt", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    findUnique.mockResolvedValue(wonSitePackageDeal());
    sendStored.mockResolvedValue({
      status: "failed",
      error: {
        code: 100,
        subcode: 33,
        message: "Invalid parameter",
        fbtraceId: "Aabc123",
      },
    });

    await expect(sendMetaPurchaseForWonDeal("deal-1")).resolves.toBe("failed");

    const call = update.mock.calls.find(
      ([args]) => args.data?.metaPurchaseStatus === "FAILED",
    );
    expect(call).toBeTruthy();
    const [{ data }] = call as [{ data: Record<string, unknown> }];
    expect(data.stage).toBeUndefined();
    expect(data.wonAt).toBeUndefined();
    expect(data.metaPurchaseLastError).toContain("code=100");
    expect(data.metaPurchaseLastError).toContain("fbtrace_id=Aabc123");
  });

  it("nova tentativa depois de FAILED reivindica de novo e reusa o mesmo event_id", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    findUnique.mockResolvedValue(wonSitePackageDeal());
    sendStored.mockResolvedValue({ status: "sent" });

    await sendMetaPurchaseForWonDeal("deal-1");

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "deal-1",
          OR: expect.arrayContaining([
            expect.objectContaining({
              metaPurchaseStatus: { in: ["PENDING", "FAILED"] },
            }),
          ]),
        }),
      }),
    );
    expect(sendStored).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: "crm_purchase_deal-1" }),
      true,
    );
  });

  it("negócio ganho sem cliente vinculado: tratamento explícito, nunca silencioso", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    findUnique.mockResolvedValue(wonSitePackageDeal({ client: null }));

    await expect(sendMetaPurchaseForWonDeal("deal-1")).resolves.toBe("skipped");
    expect(sendStored).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metaPurchaseStatus: "SKIPPED",
          metaPurchaseLastError: expect.stringContaining("cliente"),
        }),
      }),
    );
  });

  it("valor inválido é tratado explicitamente, não envia Purchase com R$0", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    findUnique.mockResolvedValue(wonSitePackageDeal({ estimatedValue: 0 }));

    await expect(sendMetaPurchaseForWonDeal("deal-1")).resolves.toBe("skipped");
    expect(sendStored).not.toHaveBeenCalled();
  });
});
