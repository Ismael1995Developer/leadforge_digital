import { describe, expect, it } from "vitest";
import { moduleByKey, resolveEffectiveRights } from "../saas-catalog/resolve";
import type {
  CatalogModule,
  CommercialOfferVersion,
  PromotionGrant,
} from "../saas-catalog/types";
import { projectSubscription, type SubscriptionRow } from "./standing";
import type { SubscriptionStatus } from "./state-machine";

const mod = (
  key: string,
  limits: Record<string, number> = {},
  write = true,
): CatalogModule => ({ key, features: ["f"], write, limits });

const OFFER: CommercialOfferVersion = {
  id: "ver-1",
  productKey: "erp_juridico",
  limitsApproved: true,
  packages: {
    free: [mod("erp.processos", { openCases: 10 })],
    plus: [mod("erp.processos", { openCases: 100 })],
    premium: [
      mod("erp.processos", { openCases: 1000 }),
      mod("erp.premium_only", { items: 5 }),
    ],
  },
  promotion: {
    durationDays: 90,
    modules: [
      mod("erp.processos", { openCases: 500 }),
      mod("erp.promo", { x: 1 }),
    ],
  },
};

const START = new Date("2032-01-01T03:00:00Z");
const END = new Date("2032-02-01T03:00:00Z"); // dia D (meia-noite em São Paulo)
const PROMOTION: PromotionGrant = {
  organizationId: "org-1",
  productKey: "erp_juridico",
  offerVersionId: "ver-1",
  startsAt: START,
  endsAt: new Date(START.getTime() + 90 * 86_400_000),
};

function row(
  status: SubscriptionStatus,
  packageCode: "plus" | "premium" = "premium",
): SubscriptionRow {
  const pending = status === "pending_payment" || status === "abandoned";
  return {
    organizationId: "org-1",
    offerVersionId: "ver-1",
    status,
    suspensionReason: status === "suspended" ? "delinquency" : null,
    packageCode,
    pendingPackageCode: null,
    currentPeriodStart: pending ? null : START,
    currentPeriodEnd: pending ? null : END,
  };
}

function rightsAt(
  subscription: SubscriptionRow | null,
  now: Date,
  extra: { ended?: "plus" | "premium" | null } = {},
) {
  const projection = projectSubscription(subscription, "erp_juridico", now);
  return {
    projection,
    rights: resolveEffectiveRights({
      organizationId: "org-1",
      productKey: "erp_juridico",
      offer: OFFER,
      promotion: PROMOTION,
      paidPackage: projection.paidPackage,
      addons: [],
      usage: {},
      promotionForfeited: projection.promotionForfeited,
      endedPaidPackage: extra.ended ?? projection.endedPackage,
      now,
    }),
  };
}

const IN_PERIOD = new Date("2032-01-15T15:00:00Z");

describe("assinatura pendente não concede direito pago (D25)", () => {
  it.each(["pending_payment", "abandoned"] as const)(
    "%s: segue o Free e a promoção ainda vale",
    (status) => {
      const { projection, rights } = rightsAt(row(status), IN_PERIOD);
      expect(projection.paidPackage).toBeNull();
      expect(projection.promotionForfeited).toBe(false);
      expect(rights.paidPackageApplies).toBe(false);
      expect(rights.promotionApplies).toBe(true);
      expect(moduleByKey(rights, "erp.processos")?.limits.openCases).toBe(500);
      expect(moduleByKey(rights, "erp.premium_only")).toBeUndefined();
    },
  );

  it("sem assinatura nada muda em relação ao catálogo de antes", () => {
    const { rights } = rightsAt(null, IN_PERIOD);
    expect(rights.promotionApplies).toBe(true);
    expect(rights.generatesInvoice).toBe(false);
  });
});

describe("ativação paga encerra a promoção (D25)", () => {
  it("ativo, ainda dentro dos 90 dias: o pacote pago manda e a promoção não volta", () => {
    const { projection, rights } = rightsAt(row("active"), IN_PERIOD);
    expect(projection.promotionForfeited).toBe(true);
    expect(rights.promotionApplies).toBe(false);
    expect(rights.paidPackageApplies).toBe(true);
    expect(moduleByKey(rights, "erp.processos")?.limits.openCases).toBe(1000);
    expect(moduleByKey(rights, "erp.premium_only")?.access).toBe("operate");
    // módulo que só a promoção dava fica em leitura e exportação, não some
    expect(moduleByKey(rights, "erp.promo")?.access).toBe("read_export");
    expect(moduleByKey(rights, "erp.promo")?.canCreate).toBe(false);
    expect(rights.generatesInvoice).toBe(false);
  });

  it("depois de pagar e encerrar, a promoção não reabre mesmo dentro da janela", () => {
    for (const status of ["ended", "refunded"] as const) {
      const { rights } = rightsAt(row(status), IN_PERIOD);
      expect(rights.promotionApplies).toBe(false);
      expect(rights.paidPackageApplies).toBe(false);
      expect(moduleByKey(rights, "erp.processos")?.limits.openCases).toBe(10);
    }
  });
});

describe("o tempo manda mais que o estado gravado (job atrasado não estende o acesso)", () => {
  it("ativo no banco, mas além do fim: D a D+3 opera em atraso", () => {
    const { rights } = rightsAt(
      row("active"),
      new Date("2032-02-04T02:59:59Z"),
    );
    expect(rights.paidPackageApplies).toBe(true);
    expect(moduleByKey(rights, "erp.premium_only")?.canCreate).toBe(true);
  });

  it("D+4 vira só leitura: escrever e criar bloqueados, ler e exportar abertos", () => {
    const { rights } = rightsAt(
      row("active"),
      new Date("2032-02-05T03:00:00Z"),
    );
    const premiumOnly = moduleByKey(rights, "erp.premium_only");
    expect(premiumOnly?.canRead).toBe(true);
    expect(premiumOnly?.canExport).toBe(true);
    expect(premiumOnly?.canCreate).toBe(false);
    expect(premiumOnly?.write).toBe(false);
  });

  it("D+6 suspende: nada some, tudo fica em leitura e exportação", () => {
    const { rights, projection } = rightsAt(
      row("active"),
      new Date("2032-02-07T03:00:00Z"),
    );
    expect(projection.paidPackage).toBeNull();
    expect(rights.paidPackageApplies).toBe(false);
    const premiumOnly = moduleByKey(rights, "erp.premium_only");
    expect(premiumOnly?.access).toBe("read_export");
    expect(premiumOnly?.canRead).toBe(true);
    expect(premiumOnly?.canExport).toBe(true);
    expect(premiumOnly?.canCreate).toBe(false);
  });

  it("o estado gravado mais restritivo vale mesmo que o relógio ainda não o exija", () => {
    const { projection } = rightsAt(row("read_only"), IN_PERIOD);
    expect(projection.paidPackage?.standing).toBe("read_only");
    const suspended = rightsAt(row("suspended"), IN_PERIOD);
    expect(suspended.projection.paidPackage).toBeNull();
    expect(suspended.projection.endedPackage).toBe("premium");
  });
});

describe("cancelamento e downgrade sem apagar (D2)", () => {
  it("cancelado no fim do período: opera até o fim e depois só lê e exporta", () => {
    const during = rightsAt(row("cancel_at_period_end"), IN_PERIOD);
    expect(moduleByKey(during.rights, "erp.premium_only")?.canCreate).toBe(
      true,
    );

    const after = rightsAt(row("cancel_at_period_end"), END);
    expect(after.rights.paidPackageApplies).toBe(false);
    const premiumOnly = moduleByKey(after.rights, "erp.premium_only");
    expect(premiumOnly?.access).toBe("read_export");
    expect(premiumOnly?.canExport).toBe(true);
    expect(premiumOnly?.canCreate).toBe(false);
    // o Free e os limites do Free voltam; o que exceder só bloqueia criar
    expect(moduleByKey(after.rights, "erp.processos")?.limits.openCases).toBe(
      10,
    );
  });

  it("downgrade para Plus: o que era só do Premium vira leitura e exportação", () => {
    const { rights } = rightsAt(row("active", "plus"), IN_PERIOD, {
      ended: "premium",
    });
    expect(moduleByKey(rights, "erp.processos")?.limits.openCases).toBe(100);
    const premiumOnly = moduleByKey(rights, "erp.premium_only");
    expect(premiumOnly?.access).toBe("read_export");
    expect(premiumOnly?.canRead).toBe(true);
    expect(premiumOnly?.canExport).toBe(true);
    expect(premiumOnly?.canCreate).toBe(false);
  });

  it("acima da cota nova nada é apagado: só criar mais fica bloqueado", () => {
    const projection = projectSubscription(
      row("active", "plus"),
      "erp_juridico",
      IN_PERIOD,
    );
    const rights = resolveEffectiveRights({
      organizationId: "org-1",
      productKey: "erp_juridico",
      offer: OFFER,
      promotion: PROMOTION,
      paidPackage: projection.paidPackage,
      addons: [],
      usage: { "erp.processos": { openCases: 400 } },
      promotionForfeited: true,
      endedPaidPackage: "premium",
      now: IN_PERIOD,
    });
    const processos = moduleByKey(rights, "erp.processos");
    expect(processos?.overQuota).toBe(true);
    expect(processos?.canCreate).toBe(false);
    expect(processos?.canRead).toBe(true);
    expect(processos?.canExport).toBe(true);
  });
});

describe("compatibilidade com o resolvedor anterior", () => {
  it("sem os campos novos o resultado é o de antes", () => {
    const before = resolveEffectiveRights({
      organizationId: "org-1",
      productKey: "erp_juridico",
      offer: OFFER,
      promotion: PROMOTION,
      paidPackage: null,
      addons: [],
      usage: {},
      now: IN_PERIOD,
    });
    expect(before.promotionApplies).toBe(true);
    expect(before.paidPackageApplies).toBe(false);
    expect(moduleByKey(before, "erp.processos")?.limits.openCases).toBe(500);
  });
});
