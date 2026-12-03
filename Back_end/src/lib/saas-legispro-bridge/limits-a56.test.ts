/**
 * A5.6 — o que a ponte envia ao LegisPro como cota, em cada situação
 * comercial. Isenção, promoção, pagamento pendente, estorno e extras.
 * Só números sintéticos do rascunho do catálogo; nada de preço.
 */
import { describe, expect, it } from "vitest";
import { ERP_OFFER_DRAFT_V1 } from "../saas-catalog/draft-catalog";
import { resolveEffectiveRights } from "../saas-catalog/resolve";
import type {
  AddonGrant,
  EffectiveRightsInput,
  PackageSubscription,
  PaidStanding,
  SaasPackageCode,
} from "../saas-catalog/types";
import {
  legisproCommercialMode,
  legisproLimitsFromRights,
  legisproModulesFromRights,
} from "./modules";

const ORG = "org-a56";
const NOW = new Date("2026-12-03T12:00:00Z");
const DAY = 86_400_000;

/**
 * Oferta publicada: o Basic é pago (sem piso gratuito). Valores sintéticos,
 * só para ligar o preço do Basic; nenhum preço real.
 */
const PRICED_OFFER = {
  ...ERP_OFFER_DRAFT_V1,
  pricing: {
    stage: "internal_test" as const,
    currency: "BRL" as const,
    packages: { free: { monthlyCents: 1 } },
  },
};

function rights(overrides: Partial<EffectiveRightsInput> = {}) {
  return resolveEffectiveRights({
    organizationId: ORG,
    productKey: "erp_juridico",
    offer: PRICED_OFFER,
    promotion: null,
    paidPackage: null,
    addons: [],
    usage: {},
    now: NOW,
    ...overrides,
  });
}

function paid(
  packageCode: SaasPackageCode,
  standing: PaidStanding = "active",
  periodEndsAt: Date | null = new Date(NOW.getTime() + 20 * DAY),
): PackageSubscription {
  return {
    organizationId: ORG,
    productKey: "erp_juridico",
    offerVersionId: ERP_OFFER_DRAFT_V1.id,
    packageCode,
    standing,
    periodEndsAt,
  };
}

const promotionInWindow = {
  organizationId: ORG,
  productKey: "erp_juridico" as const,
  offerVersionId: ERP_OFFER_DRAFT_V1.id,
  startsAt: new Date(NOW.getTime() - 10 * DAY),
  endsAt: new Date(NOW.getTime() + 80 * DAY),
};

const usersAddon = (amount: number, standing: PaidStanding = "active") =>
  ({
    organizationId: ORG,
    productKey: "erp_juridico",
    offerVersionId: ERP_OFFER_DRAFT_V1.id,
    moduleKey: "jur.essencial",
    stack: "add",
    metric: "users",
    amount,
    standing,
    periodEndsAt: new Date(NOW.getTime() + 20 * DAY),
    module: null,
  }) satisfies AddonGrant;

describe("A5.6 — cotas enviadas ao LegisPro", () => {
  it("Basic pago em vigor: 1 usuário (a promoção não soma por cima)", () => {
    const limits = legisproLimitsFromRights(
      rights({ paidPackage: paid("free"), promotion: promotionInWindow }),
    );
    expect(limits.users).toBe(1);
  });

  it("isenção (pacote concedido) tem a cota do pacote concedido, nunca ilimitado", () => {
    // Isenção = pacote simulado em vigor; o Plus concedido tem 5 usuários.
    const exempt = legisproLimitsFromRights(
      rights({ paidPackage: paid("plus", "active", null) }),
    );
    expect(exempt.users).toBe(5);
    expect(exempt.activeProcesses).toBe(300);
    expect(Number.isFinite(exempt.users)).toBe(true);
    // Cobertura da regra: nenhuma cota vem ausente/infinita.
    for (const key of ["users", "storageGb", "activeProcesses"] as const) {
      expect(exempt[key]).toBeTypeOf("number");
    }
  });

  it("isenção não leva extras: sem adicional contratado, não há cota a mais", () => {
    const base = legisproLimitsFromRights(
      rights({ paidPackage: paid("plus", "active", null) }),
    );
    expect(base.users).toBe(5);
  });

  it("extra de usuário ativo soma; extra pendente/encerrado/estornado não soma", () => {
    const withActive = legisproLimitsFromRights(
      rights({ paidPackage: paid("free"), addons: [usersAddon(2)] }),
    );
    expect(withActive.users).toBe(3);
    for (const standing of ["ended", "refunded", "suspended"] as const) {
      const without = legisproLimitsFromRights(
        rights({
          paidPackage: paid("free"),
          addons: [usersAddon(2, standing)],
        }),
      );
      expect(without.users).toBe(1);
    }
  });

  it("extra repetido na lista não é o mesmo que dois extras contratados (cada linha é uma contratação)", () => {
    const two = legisproLimitsFromRights(
      rights({
        paidPackage: paid("free"),
        addons: [usersAddon(1), usersAddon(1)],
      }),
    );
    expect(two.users).toBe(3);
  });

  it("pagamento recusado/estornado/encerrado: sem cota de usuários enviada (o LegisPro fecha)", () => {
    for (const standing of ["ended", "refunded", "suspended"] as const) {
      const r = rights({ paidPackage: paid("plus", standing) });
      const limits = legisproLimitsFromRights(r);
      expect(limits.users).toBeUndefined();
      expect(limits.storageGb).toBeUndefined();
      expect(limits.activeProcesses).toBeUndefined();
    }
  });

  it("estorno derruba os módulos operáveis (fica só o essencial)", () => {
    const r = rights({ paidPackage: paid("premium", "refunded") });
    expect(legisproModulesFromRights(r)).toEqual(["essencial"]);
  });

  it("somente leitura (carência vencida): módulos continuam, mas nenhuma cota de criação é enviada", () => {
    const r = rights({ paidPackage: paid("plus", "read_only") });
    const limits = legisproLimitsFromRights(r);
    expect(limits.users).toBeUndefined();
    expect(limits.storageGb).toBeUndefined();
    expect(limits.activeProcesses).toBeUndefined();
    // os registros existentes seguem acessíveis
    expect(legisproModulesFromRights(r)).toContain("processos");
  });

  it("mudar de plano troca a cota: Plus → Basic volta a 1 (nada fica do plano anterior)", () => {
    expect(
      legisproLimitsFromRights(rights({ paidPackage: paid("plus") })).users,
    ).toBe(5);
    expect(
      legisproLimitsFromRights(rights({ paidPackage: paid("free") })).users,
    ).toBe(1);
  });

  it("sem plano pago, a promoção vigente concede os limites do pacote promocional (documentado)", () => {
    const limits = legisproLimitsFromRights(
      rights({ promotion: promotionInWindow }),
    );
    expect(limits.users).toBe(20);
  });

  it("promoção vencida e sem plano pago: nenhuma cota de criação", () => {
    const limits = legisproLimitsFromRights(
      rights({
        promotion: {
          ...promotionInWindow,
          endsAt: new Date(NOW.getTime() - DAY),
        },
      }),
    );
    expect(limits.users).toBeUndefined();
  });
});

describe("A5.6 — promoção só com direito explícito (vigência, sem plano pago, pacote autorizado)", () => {
  it("Essencial (Basic) ativo com promoção ainda vigente NÃO recebe os limites do pacote promocional", () => {
    const r = rights({
      paidPackage: paid("free"),
      promotion: promotionInWindow,
    });
    expect(r.promotionApplies).toBe(false);
    const limits = legisproLimitsFromRights(r);
    expect(limits.users).toBe(1);
    expect(limits.users).not.toBe(20);
    expect(legisproModulesFromRights(r)).not.toContain("sij");
  });

  it("Plus ativo com promoção vigente fica no teto do Plus, nunca no do pacote promocional", () => {
    const limits = legisproLimitsFromRights(
      rights({ paidPackage: paid("plus"), promotion: promotionInWindow }),
    );
    expect(limits.users).toBe(5);
  });

  it("sem concessão explícita (linha de promoção) não há limite promocional", () => {
    const limits = legisproLimitsFromRights(rights({ promotion: null }));
    expect(limits.users).toBeUndefined();
  });

  it("promoção de outra versão comercial é ignorada", () => {
    const limits = legisproLimitsFromRights(
      rights({
        promotion: { ...promotionInWindow, offerVersionId: "outra-versao" },
      }),
    );
    expect(limits.users).toBeUndefined();
  });

  it("promoção que ainda não começou não concede", () => {
    const limits = legisproLimitsFromRights(
      rights({
        promotion: {
          ...promotionInWindow,
          startsAt: new Date(NOW.getTime() + DAY),
          endsAt: new Date(NOW.getTime() + 91 * DAY),
        },
      }),
    );
    expect(limits.users).toBeUndefined();
  });

  it("segunda trava na saída: módulo só-promoção não gera cota se a promoção não vale ou há plano pago", () => {
    const base = rights({ promotion: promotionInWindow });
    expect(legisproLimitsFromRights(base).users).toBe(20);
    // Direito inconsistente (não deveria sair do cálculo): a trava corta.
    expect(
      legisproLimitsFromRights({ ...base, promotionApplies: false }).users,
    ).toBeUndefined();
    expect(
      legisproLimitsFromRights({ ...base, paidPackageApplies: true }).users,
    ).toBeUndefined();
  });
});

describe("A5.6 — modo comercial enviado ao LegisPro", () => {
  it("pacote pago em vigor opera: normal", () => {
    expect(legisproCommercialMode(rights({ paidPackage: paid("plus") }))).toBe(
      "normal",
    );
  });

  it("promoção vigente opera: normal", () => {
    expect(
      legisproCommercialMode(rights({ promotion: promotionInWindow })),
    ).toBe("normal");
  });

  it("carência vencida (somente leitura): read_only", () => {
    expect(
      legisproCommercialMode(
        rights({ paidPackage: paid("plus", "read_only") }),
      ),
    ).toBe("read_only");
  });

  it("sem direito nenhum (nenhum módulo): normal — quem decide é o bloqueio de acesso", () => {
    expect(legisproCommercialMode({ modules: [] })).toBe("normal");
  });

  it("promoção vencida em oferta sem piso gratuito: nada opera, só leitura", () => {
    const expired = rights({
      promotion: {
        ...promotionInWindow,
        endsAt: new Date(NOW.getTime() - DAY),
      },
    });
    expect(legisproCommercialMode(expired)).toBe("read_only");
  });
});
