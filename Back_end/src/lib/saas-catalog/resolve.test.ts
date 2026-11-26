import { describe, expect, it } from "vitest";
import {
  ERP_OFFER_DRAFT_V1,
  FLOW_OFFER_DRAFT_V1,
  FLOW_PROJECTS_ADDON,
} from "./draft-catalog";
import { moduleByKey, resolveEffectiveRights } from "./resolve";
import type {
  AddonGrant,
  CommercialOfferVersion,
  EffectiveRightsInput,
} from "./types";

const ORG = "org-a";
const OTHER = "org-b";
const NOW = new Date("2026-11-04T15:00:00Z");
const DAY = 86_400_000;

function input(
  overrides: Partial<EffectiveRightsInput> = {},
): EffectiveRightsInput {
  return {
    organizationId: ORG,
    productKey: "leadforge_flow",
    offer: FLOW_OFFER_DRAFT_V1,
    promotion: null,
    paidPackage: null,
    addons: [],
    usage: {},
    now: NOW,
    ...overrides,
  };
}

function promo(endsAt: Date, organizationId = ORG) {
  return {
    organizationId,
    productKey: "leadforge_flow" as const,
    offerVersionId: FLOW_OFFER_DRAFT_V1.id,
    startsAt: new Date(endsAt.getTime() - 90 * DAY),
    endsAt,
  };
}

describe("resolveEffectiveRights", () => {
  it("Free permanente não gera fatura e não inclui módulo de promoção", () => {
    const rights = resolveEffectiveRights(input());
    expect(rights.generatesInvoice).toBe(false);
    expect(rights.promotionApplies).toBe(false);
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(50);
    expect(moduleByKey(rights, "flow.whatsapp")?.limits.connections).toBe(1);
    expect(moduleByKey(rights, "flow.marketing")).toBeUndefined();
    expect(FLOW_OFFER_DRAFT_V1.limitsApproved).toBe(false);
  });

  it("promoção vigente eleva a faixa e não é cobrança", () => {
    const rights = resolveEffectiveRights(
      input({ promotion: promo(new Date(NOW.getTime() + DAY)) }),
    );
    expect(rights.generatesInvoice).toBe(false);
    expect(rights.promotionApplies).toBe(true);
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(5_000);
    expect(moduleByKey(rights, "flow.marketing")?.canCreate).toBe(true);
  });

  it("promoção vencida volta ao Free, preserva leitura e bloqueia consumo novo", () => {
    const rights = resolveEffectiveRights(
      input({
        promotion: promo(new Date(NOW.getTime() - DAY)),
        usage: { "flow.crm": { openDeals: 800 } },
      }),
    );
    const crm = moduleByKey(rights, "flow.crm");
    const marketing = moduleByKey(rights, "flow.marketing");
    expect(rights.promotionApplies).toBe(false);
    expect(crm?.limits.openDeals).toBe(50);
    expect(crm?.overQuota).toBe(true);
    expect(crm?.canCreate).toBe(false);
    expect(crm?.canRead).toBe(true);
    expect(crm?.canExport).toBe(true);
    expect(marketing?.access).toBe("read_export");
    expect(marketing?.canCreate).toBe(false);
    expect(marketing?.canRead).toBe(true);
  });

  it("pacote pago substitui a faixa e a promoção não dobra a cota", () => {
    const rights = resolveEffectiveRights(
      input({
        promotion: promo(new Date(NOW.getTime() + DAY)),
        paidPackage: {
          organizationId: ORG,
          productKey: "leadforge_flow",
          offerVersionId: FLOW_OFFER_DRAFT_V1.id,
          packageCode: "plus",
          standing: "active",
          periodEndsAt: new Date(NOW.getTime() + 30 * DAY),
        },
      }),
    );
    expect(rights.promotionApplies).toBe(false);
    expect(rights.paidPackageApplies).toBe(true);
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(500);
    expect(moduleByKey(rights, "flow.marketing")?.canCreate).toBe(false);
    expect(moduleByKey(rights, "flow.marketing")?.canRead).toBe(true);
  });

  it("módulo avulso liga o que o pacote não tem e não duplica o que já está incluído", () => {
    const projects: AddonGrant = {
      organizationId: ORG,
      productKey: "leadforge_flow",
      offerVersionId: FLOW_OFFER_DRAFT_V1.id,
      moduleKey: "flow.projetos",
      stack: "grant",
      metric: null,
      amount: null,
      standing: "active",
      periodEndsAt: null,
      module: FLOW_PROJECTS_ADDON,
    };
    const duplicateCrm: AddonGrant = {
      ...projects,
      moduleKey: "flow.crm",
      module: {
        key: "flow.crm",
        features: ["deal"],
        write: true,
        limits: { openDeals: 9_999 },
      },
    };
    const extraConnection: AddonGrant = {
      ...projects,
      moduleKey: "flow.whatsapp",
      stack: "add",
      metric: "connections",
      amount: 1,
      module: null,
    };
    const rights = resolveEffectiveRights(
      input({ addons: [projects, duplicateCrm, extraConnection] }),
    );
    expect(moduleByKey(rights, "flow.projetos")?.canCreate).toBe(true);
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(50);
    expect(moduleByKey(rights, "flow.whatsapp")?.limits.connections).toBe(2);
  });

  it("ignora concessão de outra organização, outro produto e outra versão", () => {
    const rights = resolveEffectiveRights(
      input({
        promotion: promo(new Date(NOW.getTime() + DAY), OTHER),
        paidPackage: {
          organizationId: OTHER,
          productKey: "leadforge_flow",
          offerVersionId: "flow-draft-v2",
          packageCode: "premium",
          standing: "active",
          periodEndsAt: null,
        },
        addons: [
          {
            organizationId: OTHER,
            productKey: "erp_juridico",
            offerVersionId: FLOW_OFFER_DRAFT_V1.id,
            moduleKey: "flow.projetos",
            stack: "grant",
            metric: null,
            amount: null,
            standing: "active",
            periodEndsAt: null,
            module: FLOW_PROJECTS_ADDON,
          },
        ],
      }),
    );
    expect(rights.organizationId).toBe(ORG);
    expect(rights.promotionApplies).toBe(false);
    expect(rights.paidPackageApplies).toBe(false);
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(50);
    expect(moduleByKey(rights, "flow.projetos")).toBeUndefined();
  });

  it("linhas repetidas do mesmo módulo não somam cota", () => {
    const doubled: CommercialOfferVersion = {
      ...FLOW_OFFER_DRAFT_V1,
      packages: {
        ...FLOW_OFFER_DRAFT_V1.packages,
        free: [
          ...FLOW_OFFER_DRAFT_V1.packages.free,
          {
            key: "flow.crm",
            features: ["deal"],
            write: true,
            limits: { openDeals: 50 },
          },
        ],
      },
    };
    const rights = resolveEffectiveRights(input({ offer: doubled }));
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(50);
  });

  it("flag técnica não concede módulo; bloqueio comercial preserva leitura; emergência corta o acesso", () => {
    const granted = resolveEffectiveRights(
      input({ technicalFlags: { "flow.projetos": "block_create" } }),
    );
    expect(moduleByKey(granted, "flow.projetos")).toBeUndefined();

    const commercial = resolveEffectiveRights(
      input({ technicalFlags: { "flow.crm": "block_create" } }),
    );
    const crm = moduleByKey(commercial, "flow.crm");
    expect(crm?.killedByFlag).toBe(true);
    expect(crm?.canCreate).toBe(false);
    expect(crm?.canRead).toBe(true);
    expect(crm?.canExport).toBe(true);

    const emergency = resolveEffectiveRights(
      input({ technicalFlags: { "flow.crm": "emergency" } }),
    );
    const blocked = moduleByKey(emergency, "flow.crm");
    expect(blocked?.killedByFlag).toBe(true);
    expect(blocked?.canCreate).toBe(false);
    expect(blocked?.canRead).toBe(false);
    expect(blocked?.canExport).toBe(false);
  });

  it("pacote suspenso cai no Free; inadimplência dentro da carência mantém a faixa paga", () => {
    const suspended = resolveEffectiveRights(
      input({
        paidPackage: {
          organizationId: ORG,
          productKey: "leadforge_flow",
          offerVersionId: FLOW_OFFER_DRAFT_V1.id,
          packageCode: "premium",
          standing: "suspended",
          periodEndsAt: new Date(NOW.getTime() + DAY),
        },
      }),
    );
    expect(suspended.paidPackageApplies).toBe(false);
    expect(moduleByKey(suspended, "flow.crm")?.limits.openDeals).toBe(50);

    const grace = resolveEffectiveRights(
      input({
        paidPackage: {
          organizationId: ORG,
          productKey: "leadforge_flow",
          offerVersionId: FLOW_OFFER_DRAFT_V1.id,
          packageCode: "premium",
          standing: "past_due",
          periodEndsAt: new Date(NOW.getTime() + DAY),
        },
      }),
    );
    expect(grace.paidPackageApplies).toBe(true);
    expect(moduleByKey(grace, "flow.crm")?.limits.openDeals).toBe(5_000);
    expect(moduleByKey(grace, "flow.crm")?.canCreate).toBe(true);
  });

  it("somente leitura da assinatura preserva exportação e recusa criação", () => {
    const rights = resolveEffectiveRights(
      input({
        paidPackage: {
          organizationId: ORG,
          productKey: "leadforge_flow",
          offerVersionId: FLOW_OFFER_DRAFT_V1.id,
          packageCode: "plus",
          standing: "read_only",
          periodEndsAt: null,
        },
      }),
    );
    expect(moduleByKey(rights, "flow.crm")?.canCreate).toBe(false);
    expect(moduleByKey(rights, "flow.crm")?.canExport).toBe(true);
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(500);
  });

  it("D2 entre versões: módulo que saiu da oferta fica em leitura e exportação, sem criar nem sobrescrever o que opera", () => {
    const legacy = {
      key: "flow.legado",
      features: ["f"],
      write: true,
      limits: { items: 7 },
    };
    const operated = FLOW_OFFER_DRAFT_V1.packages.free[0];
    const rights = resolveEffectiveRights(
      input({
        legacyModules: [
          legacy,
          { ...operated, limits: { openDeals: 999_999 } },
        ],
      }),
    );
    expect(moduleByKey(rights, "flow.legado")).toMatchObject({
      access: "read_export",
      write: false,
      canCreate: false,
      canRead: true,
      canExport: true,
      overQuota: false,
    });
    // o módulo que a versão vigente opera não é trocado pelo legado
    expect(moduleByKey(rights, operated.key)?.access).toBe("operate");
    expect(moduleByKey(rights, operated.key)?.limits).not.toEqual({
      openDeals: 999_999,
    });
    // sem legado, nada muda (compatibilidade)
    expect(
      moduleByKey(resolveEffectiveRights(input()), "flow.legado"),
    ).toBeUndefined();
  });
});

describe("Basic pago (028.2)", () => {
  const paidBasicOffer: CommercialOfferVersion = {
    ...FLOW_OFFER_DRAFT_V1,
    pricing: {
      stage: "internal_test",
      currency: "BRL",
      packages: { free: { monthlyCents: 2900 } },
    },
  };

  it("sem assinar, versão com Basic pago não tem piso gratuito", () => {
    const rights = resolveEffectiveRights(input({ offer: paidBasicOffer }));
    expect(rights.modules).toEqual([]);
    expect(rights.packageCode).toBe("free");
    expect(rights.paidPackageApplies).toBe(false);
  });

  it("sem assinar, só a promoção vigente libera módulos", () => {
    const rights = resolveEffectiveRights(
      input({
        offer: paidBasicOffer,
        promotion: promo(new Date(NOW.getTime() + DAY)),
      }),
    );
    expect(rights.promotionApplies).toBe(true);
    expect(moduleByKey(rights, "flow.crm")?.canCreate).toBe(true);
  });

  it("assinante do Basic pago recebe os módulos do pacote", () => {
    const rights = resolveEffectiveRights(
      input({
        offer: paidBasicOffer,
        paidPackage: {
          organizationId: ORG,
          productKey: "leadforge_flow",
          offerVersionId: paidBasicOffer.id,
          packageCode: "free",
          standing: "active",
          periodEndsAt: new Date(NOW.getTime() + 30 * DAY),
        },
      }),
    );
    expect(rights.paidPackageApplies).toBe(true);
    expect(moduleByKey(rights, "flow.crm")?.canCreate).toBe(true);
  });

  it("versão sem preço no Basic mantém o piso gratuito de sempre", () => {
    const rights = resolveEffectiveRights(input());
    expect(moduleByKey(rights, "flow.crm")?.limits.openDeals).toBe(50);
  });

  it("promoção e pacote gratuito não somam cota de extra; o extra pago soma", () => {
    const offer = structuredClone(ERP_OFFER_DRAFT_V1);
    const promoProcessos = offer.promotion!.modules.find(
      (module) => module.key === "jur.processos",
    )!;
    promoProcessos.limits.djenOabs = 4;
    const freeProcessos = offer.packages.free.find(
      (module) => module.key === "jur.processos",
    )!;
    freeProcessos.limits.djenOabs = 3;

    const promoOnly = resolveEffectiveRights({
      organizationId: ORG,
      productKey: "erp_juridico",
      offer,
      promotion: {
        organizationId: ORG,
        productKey: "erp_juridico",
        offerVersionId: offer.id,
        startsAt: new Date(NOW.getTime() - DAY),
        endsAt: new Date(NOW.getTime() + DAY),
      },
      paidPackage: null,
      addons: [],
      usage: {},
      now: NOW,
    });
    expect(promoOnly.promotionApplies).toBe(true);
    expect(
      moduleByKey(promoOnly, "jur.processos")?.limits.djenOabs,
    ).toBeUndefined();
    expect(moduleByKey(promoOnly, "jur.essencial")?.limits.users).toBe(20);
    expect(
      moduleByKey(promoOnly, "jur.processos")?.limits.activeProcesses,
    ).toBe(2_000);

    const withPaidExtra = resolveEffectiveRights({
      organizationId: ORG,
      productKey: "erp_juridico",
      offer,
      promotion: {
        organizationId: ORG,
        productKey: "erp_juridico",
        offerVersionId: offer.id,
        startsAt: new Date(NOW.getTime() - DAY),
        endsAt: new Date(NOW.getTime() + DAY),
      },
      paidPackage: null,
      addons: [
        {
          organizationId: ORG,
          productKey: "erp_juridico",
          offerVersionId: offer.id,
          moduleKey: "jur.processos",
          stack: "add",
          metric: "djenOabs",
          amount: 2,
          standing: "active",
          periodEndsAt: null,
          module: null,
        },
      ],
      usage: {},
      now: NOW,
    });
    expect(moduleByKey(withPaidExtra, "jur.processos")?.limits.djenOabs).toBe(
      2,
    );
    expect(moduleByKey(withPaidExtra, "jur.essencial")?.limits.users).toBe(20);
  });
});
