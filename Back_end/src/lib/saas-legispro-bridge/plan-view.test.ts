import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

const offer = {
  productKey: "erp_juridico",
  versionNumber: 3,
  currency: "BRL",
  packages: [
    {
      code: "free",
      label: "Basic",
      monthlyCents: 0,
      yearlyCents: 0,
      modules: [],
    },
    {
      code: "plus",
      label: "Plus",
      monthlyCents: 9900,
      yearlyCents: 99000,
      modules: [],
    },
    {
      code: "premium",
      label: "Premium",
      monthlyCents: 19900,
      yearlyCents: 199000,
      modules: [],
    },
  ],
  addons: [
    {
      key: "oab_extra",
      label: "OAB adicional",
      summary: "+1 OAB",
      packages: ["plus"],
      monthlyCents: 4900,
      yearlyCents: null,
    },
    {
      key: "oab_monitoramento",
      label: "OAB no monitoramento",
      summary: null,
      packages: ["plus"],
      monthlyCents: 9900,
      yearlyCents: null,
      onSale: false,
    },
    {
      key: "so_premium",
      label: "Só Premium",
      summary: null,
      packages: ["premium"],
      monthlyCents: 100,
      yearlyCents: null,
    },
  ],
  services: [
    {
      key: "treino",
      label: "Treinamento",
      amountCents: 30000,
      packages: ["plus", "premium"],
    },
    { key: "so_free", label: "Outro", amountCents: 1, packages: ["free"] },
  ],
  promotionDays: null,
  trialDays: 0,
};

vi.mock("@backend/lib/saas-catalog/public-offer", () => ({
  toPublicOffer: () => offer,
}));
vi.mock("@backend/lib/saas-catalog/publication", () => ({
  parseOfferSnapshot: () => ({}),
}));
vi.mock("@backend/lib/saas-catalog/package-labels", () => ({
  loadPackageLabels: async () => ({
    free: "Basic",
    plus: "Plus",
    premium: "Premium",
  }),
}));

import { loadLegisproExtrasView, loadLegisproPlanView } from "./plan-view";

const charge = (n: number, status = "paid") => ({
  id: `c${n}`,
  status,
  amountCents: 9900,
  currency: "BRL",
  dueAt: new Date("2026-11-10T00:00:00Z"),
  periodStart: new Date("2026-11-01T00:00:00Z"),
  periodEnd: new Date("2026-12-01T00:00:00Z"),
  paidAt: status === "paid" ? new Date("2026-11-02T00:00:00Z") : null,
  // campos que NUNCA podem sair da ponte
  lines: [{ secret: true }],
  attempts: [{ checkoutUrl: "https://mp/x" }],
});

function fakeDb(subscription: unknown): PrismaClient {
  return {
    saasSubscription: { findFirst: vi.fn(async () => subscription) },
    saasOrganizationProduct: {
      findFirst: vi.fn(async () => ({
        offerVersion: {
          publishedAt: new Date(),
          versionNumber: 3,
          snapshot: {},
        },
      })),
    },
  } as unknown as PrismaClient;
}

const plus = {
  packageCode: "plus",
  billingCycle: "monthly",
  status: "active",
  currentPeriodEnd: new Date("2026-12-01T00:00:00Z"),
  pendingPackageCode: null,
  holderUserId: "u1",
  externalSubscriptionId: "SUBS-EXTERNA-9",
  addons: [
    { addonKey: "oab_extra", status: "active" },
    { addonKey: "velho", status: "ended" },
    { addonKey: "desistiu", status: "cancelled" },
  ],
  charges: [charge(1, "open"), charge(2), charge(3)],
};

describe("loadLegisproPlanView", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sem assinatura devolve tudo vazio", async () => {
    const view = await loadLegisproPlanView(fakeDb(null), "org1");
    expect(view).toEqual({
      subscription: null,
      addons: [],
      nextCharge: null,
      invoices: [],
    });
  });

  it("mostra plano, extras vivos, próxima cobrança e só dados mínimos", async () => {
    const view = await loadLegisproPlanView(fakeDb(plus), "org1");
    expect(view.subscription?.packageLabel).toBe("Plus");
    expect(view.addons).toEqual([{ label: "OAB adicional", status: "active" }]);
    expect(view.nextCharge?.amountCents).toBe(9900);
    expect(view.invoices).toHaveLength(3);
    const json = JSON.stringify(view);
    expect(json).not.toContain("checkoutUrl");
    expect(json).not.toContain("secret");
    expect(json).not.toContain("holderUserId");
    expect(json).not.toContain("SUBS-EXTERNA-9");
  });
});

describe("loadLegisproExtrasView", () => {
  it("lista só extras e serviços compatíveis com o plano e propõe o upgrade", async () => {
    const view = await loadLegisproExtrasView(fakeDb(plus), "org1");
    // Feature-074.9: o extra fora de venda (fornecedor pago) não aparece.
    expect(view.addons.map((a) => a.key)).toEqual(["oab_extra"]);
    expect(view.services.map((s) => s.key)).toEqual(["treino"]);
    expect(view.upgrade?.targetLabel).toBe("Premium");
    expect(view.upgrade?.priceCents).toBe(19900);
  });

  it("manda o preço de cada plano da versão do escritório (o que será cobrado)", async () => {
    const view = await loadLegisproExtrasView(fakeDb(plus), "org1");
    expect(
      Object.fromEntries(view.plans.map((p) => [p.code, p.monthlyCents])),
    ).toEqual({ free: 0, plus: 9900, premium: 19900 });
  });

  it("sem assinatura trata como plano gratuito", async () => {
    const view = await loadLegisproExtrasView(fakeDb(null), "org1");
    expect(view.services.map((s) => s.key)).toEqual(["so_free"]);
    expect(view.upgrade?.targetLabel).toBe("Plus");
  });
});
