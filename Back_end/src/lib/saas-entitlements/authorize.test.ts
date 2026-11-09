import { describe, expect, it } from "vitest";
import { internalFlowOfferSnapshot } from "../saas-signup/internal-offer";
import { moduleByKey, resolveEffectiveRights } from "../saas-catalog/resolve";
import type {
  AddonGrant,
  CommercialOfferVersion,
  EffectiveRights,
  EffectiveRightsInput,
  PackageSubscription,
  PaidStanding,
  TechnicalModuleFlag,
} from "../saas-catalog/types";
import { authorizeOperation } from "./authorize";
import { requestFor, type OperationKey } from "./operations";
import { trustedUsage } from "./quota";
import type {
  EntitlementSubject,
  OperationRequest,
  TrustedUsage,
} from "./types";

// Fixtures INTERNAL_TEST (D6): números de teste, nunca tabela comercial.
const snapshot = internalFlowOfferSnapshot();
const OFFER: CommercialOfferVersion = {
  id: "offer-internal-test",
  productKey: "leadforge_flow",
  limitsApproved: false,
  packages: snapshot.packages,
  promotion: snapshot.promotion,
};
const ORG = "org-aaaaaaaa";
const OTHER = "org-bbbbbbbb";
const NOW = new Date("2026-11-08T12:00:00Z");
const DAY = 86_400_000;

function resolve(overrides: Partial<EffectiveRightsInput> = {}) {
  return resolveEffectiveRights({
    organizationId: ORG,
    productKey: "leadforge_flow",
    offer: OFFER,
    promotion: null,
    paidPackage: null,
    addons: [],
    usage: {},
    now: NOW,
    ...overrides,
  });
}

function paid(
  packageCode: "plus" | "premium",
  standing: PaidStanding = "active",
  periodEndsAt: Date | null = null,
  organizationId = ORG,
): PackageSubscription {
  return {
    organizationId,
    productKey: "leadforge_flow",
    offerVersionId: OFFER.id,
    packageCode,
    standing,
    periodEndsAt,
  };
}

function subject(
  rights: EffectiveRights | null,
  overrides: { organizationId?: string; rightsAsOf?: Date } = {},
): EntitlementSubject {
  return {
    kind: "saas",
    organizationId: overrides.organizationId ?? ORG,
    rights,
    rightsAsOf: overrides.rightsAsOf ?? NOW,
  };
}

const used = (metric: string, value: number): TrustedUsage =>
  trustedUsage(metric, value, "db_count");

function decide(
  rights: EffectiveRights | null,
  key: OperationKey,
  extras: { delta?: number; usage?: TrustedUsage } = {},
) {
  return authorizeOperation(subject(rights), requestFor(key, extras), {
    now: NOW,
  });
}

function dealCreate(rights: EffectiveRights, usedDeals: number, delta = 1) {
  return decide(rights, "crm.deal.create", {
    delta,
    usage: used("openDeals", usedDeals),
  });
}

describe("Free", () => {
  const free = resolve();

  it("cria negócio até o teto de 10 e recusa o 11º", () => {
    expect(dealCreate(free, 9).outcome).toBe("allow");
    const at = dealCreate(free, 10);
    expect(at).toMatchObject({ outcome: "deny", reason: "quota_exceeded" });
    expect(at.audit).toMatchObject({ limit: 10, used: 10, delta: 1 });
  });

  it("criar contato não é bloqueado por métricas de outros módulos com teto 0", () => {
    // O resolvedor diz que o módulo não pode criar nada (atCap em TODAS as
    // métricas, e `automations`/`aiCents` valem 0). O motor olha só a operação.
    expect(moduleByKey(free, "flow.crm")?.canCreate).toBe(false);
    expect(decide(free, "crm.contact.create")).toMatchObject({
      outcome: "allow",
    });
    expect(decide(free, "projects.task.create").outcome).toBe("allow");
  });

  it("métricas são independentes: usuários no teto não impedem criar negócio", () => {
    expect(
      decide(free, "users.add", { usage: used("users", 1) }),
    ).toMatchObject({ outcome: "deny", reason: "quota_exceeded" });
    expect(dealCreate(free, 0).outcome).toBe("allow");
    expect(decide(free, "users.add", { usage: used("users", 0) }).outcome).toBe(
      "allow",
    );
  });

  it("armazenamento respeita delta: 60 MB usados + 50 MB passam de 100", () => {
    const over = decide(free, "files.upload", {
      delta: 50,
      usage: trustedUsage("storageMb", 60, "storage_sum"),
    });
    expect(over).toMatchObject({ outcome: "deny", reason: "quota_exceeded" });
    const fits = decide(free, "files.upload", {
      delta: 40,
      usage: trustedUsage("storageMb", 60, "storage_sum"),
    });
    expect(fits.outcome).toBe("allow");
  });

  it("não tem WhatsApp nem automação; IA e mensagens têm teto 0", () => {
    expect(
      decide(free, "whatsapp.connect", {
        usage: used("whatsappConnections", 0),
      }),
    ).toMatchObject({ outcome: "deny", reason: "no_module" });
    expect(
      decide(free, "automation.run", { usage: used("automations", 0) }),
    ).toMatchObject({ outcome: "deny", reason: "no_module" });
    expect(
      decide(free, "ai.crm.suggest", { usage: used("aiCents", 0) }),
    ).toMatchObject({ outcome: "deny", reason: "metric_not_included" });
  });

  it("lê e exporta relatório do Free", () => {
    expect(decide(free, "analytics.report.read").outcome).toBe("allow");
    expect(decide(free, "analytics.report.export").outcome).toBe("allow");
  });
});

describe("Plus e Premium", () => {
  it("Plus: 1 conexão de WhatsApp, 100 automações, 200 negócios", () => {
    const plus = resolve({ paidPackage: paid("plus") });
    expect(
      decide(plus, "whatsapp.connect", {
        usage: used("whatsappConnections", 0),
      }).outcome,
    ).toBe("allow");
    expect(
      decide(plus, "whatsapp.connect", {
        usage: used("whatsappConnections", 1),
      }),
    ).toMatchObject({ outcome: "deny", reason: "quota_exceeded" });
    expect(
      decide(plus, "automation.run", { usage: used("automations", 99) })
        .outcome,
    ).toBe("allow");
    expect(
      decide(plus, "automation.run", { usage: used("automations", 100) }),
    ).toMatchObject({ outcome: "deny", reason: "quota_exceeded" });
    expect(dealCreate(plus, 199).outcome).toBe("allow");
    expect(dealCreate(plus, 200).outcome).toBe("deny");
  });

  it("Premium: 3 conexões, 1.000 automações, 1.000 negócios", () => {
    const premium = resolve({ paidPackage: paid("premium") });
    expect(
      decide(premium, "whatsapp.connect", {
        usage: used("whatsappConnections", 2),
      }).outcome,
    ).toBe("allow");
    expect(
      decide(premium, "whatsapp.connect", {
        usage: used("whatsappConnections", 3),
      }).outcome,
    ).toBe("deny");
    expect(dealCreate(premium, 999).outcome).toBe("allow");
    expect(dealCreate(premium, 1_000).outcome).toBe("deny");
  });

  it("mensagens e IA seguem em 0 mesmo no Premium (sem complemento)", () => {
    const premium = resolve({ paidPackage: paid("premium") });
    expect(
      decide(premium, "whatsapp.message.send", { usage: used("messages", 0) }),
    ).toMatchObject({ outcome: "deny", reason: "metric_not_included" });
    expect(
      decide(premium, "ai.crm.suggest", { usage: used("aiCents", 0) }),
    ).toMatchObject({ outcome: "deny", reason: "metric_not_included" });
  });
});

describe("complementos", () => {
  function addon(over: Partial<AddonGrant>): AddonGrant {
    return {
      organizationId: ORG,
      productKey: "leadforge_flow",
      offerVersionId: OFFER.id,
      moduleKey: "flow.crm",
      stack: "add",
      metric: "users",
      amount: 2,
      standing: "active",
      periodEndsAt: null,
      module: null,
      ...over,
    };
  }

  it("bloco de usuários soma ao teto do módulo", () => {
    const rights = resolve({ addons: [addon({})] });
    expect(
      decide(rights, "users.add", { usage: used("users", 2) }).outcome,
    ).toBe("allow");
    expect(
      decide(rights, "users.add", { usage: used("users", 3) }).outcome,
    ).toBe("deny");
  });

  it("bloco de IA é a única forma de abrir aiCents", () => {
    const rights = resolve({
      addons: [addon({ metric: "aiCents", amount: 500 })],
    });
    expect(
      decide(rights, "ai.crm.suggest", {
        delta: 100,
        usage: used("aiCents", 0),
      }).outcome,
    ).toBe("allow");
    expect(
      decide(rights, "ai.crm.suggest", {
        delta: 600,
        usage: used("aiCents", 0),
      }),
    ).toMatchObject({ outcome: "deny", reason: "quota_exceeded" });
  });

  it("módulo avulso liga o WhatsApp sem pacote pago", () => {
    const whatsapp = snapshot.packages.plus.find(
      (m) => m.key === "flow.whatsapp",
    )!;
    const rights = resolve({
      addons: [
        addon({
          moduleKey: "flow.whatsapp",
          stack: "grant",
          metric: null,
          amount: null,
          module: whatsapp,
        }),
      ],
    });
    expect(
      decide(rights, "whatsapp.connect", {
        usage: used("whatsappConnections", 0),
      }).outcome,
    ).toBe("allow");
  });

  it("complemento de outra organização ou vencido não concede nada", () => {
    const outra = resolve({ addons: [addon({ organizationId: OTHER })] });
    expect(
      decide(outra, "users.add", { usage: used("users", 1) }).outcome,
    ).toBe("deny");
    const vencido = resolve({
      addons: [addon({ standing: "ended" })],
    });
    expect(
      decide(vencido, "users.add", { usage: used("users", 1) }).outcome,
    ).toBe("deny");
  });
});

describe("promoção, downgrade e somente leitura (D2)", () => {
  const promo = (startsAt: Date, endsAt: Date) => ({
    organizationId: ORG,
    productKey: "leadforge_flow" as const,
    offerVersionId: OFFER.id,
    startsAt,
    endsAt,
  });

  it("promoção vigente eleva o teto de negócios (Plus sem WhatsApp)", () => {
    const rights = resolve({
      promotion: promo(
        new Date(NOW.getTime() - DAY),
        new Date(NOW.getTime() + DAY),
      ),
    });
    expect(dealCreate(rights, 199).outcome).toBe("allow");
    expect(
      decide(rights, "whatsapp.connect", {
        usage: used("whatsappConnections", 0),
      }).reason,
    ).toBe("no_module");
  });

  it("promoção que ainda não começou não concede nada (sem antecipação)", () => {
    const rights = resolve({
      promotion: promo(
        new Date(NOW.getTime() + DAY),
        new Date(NOW.getTime() + 91 * DAY),
      ),
    });
    expect(dealCreate(rights, 10).outcome).toBe("deny");
  });

  it("promoção vencida volta ao teto Free e preserva o que existe", () => {
    const rights = resolve({
      promotion: promo(
        new Date(NOW.getTime() - 91 * DAY),
        new Date(NOW.getTime() - DAY),
      ),
    });
    expect(dealCreate(rights, 10).outcome).toBe("deny");
    expect(decide(rights, "crm.deal.read").outcome).toBe("allow");
  });

  it("pacote encerrado: módulos pagos ficam em leitura e exportação, sem criar", () => {
    const rights = resolve({ endedPaidPackage: "plus" });
    const create = decide(rights, "whatsapp.connect", {
      usage: used("whatsappConnections", 0),
    });
    expect(create).toMatchObject({
      outcome: "read_only",
      reason: "read_export_only",
    });
    expect(create.audit.access).toBe("read_export");
    expect(
      authorizeOperation(
        subject(rights),
        { module: "flow.whatsapp", kind: "read" },
        { now: NOW },
      ).outcome,
    ).toBe("allow");
    expect(
      authorizeOperation(
        subject(rights),
        { module: "flow.automacao", kind: "export" },
        { now: NOW },
      ).outcome,
    ).toBe("allow");
    expect(
      authorizeOperation(
        subject(rights),
        { module: "flow.whatsapp", kind: "update" },
        { now: NOW },
      ),
    ).toMatchObject({ outcome: "read_only" });
    // D34 (recomendação): excluir pode, para voltar abaixo do teto.
    expect(
      authorizeOperation(
        subject(rights),
        { module: "flow.whatsapp", kind: "delete" },
        { now: NOW },
      ).outcome,
    ).toBe("allow");
  });

  it("assinatura em read_only: nada é criado nem editado, tudo é lido", () => {
    const rights = resolve({ paidPackage: paid("plus", "read_only") });
    expect(decide(rights, "projects.task.create")).toMatchObject({
      outcome: "read_only",
      reason: "module_read_only",
    });
    expect(
      authorizeOperation(
        subject(rights),
        { module: "flow.crm", kind: "update" },
        { now: NOW },
      ),
    ).toMatchObject({ outcome: "read_only", reason: "module_read_only" });
    expect(decide(rights, "crm.deal.read").outcome).toBe("allow");
    expect(decide(rights, "analytics.report.export").outcome).toBe("allow");
  });

  it("acima do teto: não cria, mas lê, exporta, edita e exclui", () => {
    const rights = resolve();
    expect(dealCreate(rights, 15)).toMatchObject({
      outcome: "deny",
      reason: "quota_exceeded",
    });
    expect(decide(rights, "crm.deal.read").outcome).toBe("allow");
    expect(decide(rights, "crm.deal.export").outcome).toBe("allow");
    expect(decide(rights, "crm.deal.update").outcome).toBe("allow");
    expect(decide(rights, "crm.deal.delete").outcome).toBe("allow");
  });
});

describe("assinatura e período efetivo", () => {
  it("past_due dentro da carência mantém o direito; vencida a carência, não", () => {
    const dentro = resolve({
      paidPackage: paid("plus", "past_due", new Date(NOW.getTime() + DAY)),
    });
    expect(
      decide(dentro, "whatsapp.connect", {
        usage: used("whatsappConnections", 0),
      }).outcome,
    ).toBe("allow");
    const fora = resolve({
      paidPackage: paid("plus", "past_due", new Date(NOW.getTime() - 1)),
    });
    expect(
      decide(fora, "whatsapp.connect", {
        usage: used("whatsappConnections", 0),
      }).reason,
    ).toBe("no_module");
  });

  it.each<PaidStanding>(["suspended", "ended", "refunded"])(
    "assinatura %s não concede o pacote pago",
    (standing) => {
      const rights = resolve({ paidPackage: paid("premium", standing) });
      expect(
        decide(rights, "whatsapp.connect", {
          usage: used("whatsappConnections", 0),
        }).reason,
      ).toBe("no_module");
      expect(dealCreate(rights, 10).outcome).toBe("deny");
    },
  );

  it("assinatura de outra organização não amplia o direito", () => {
    const rights = resolve({
      paidPackage: paid("premium", "active", null, OTHER),
    });
    expect(dealCreate(rights, 10).outcome).toBe("deny");
  });

  it("direito calculado para o futuro é recusado (sem concessão antecipada)", () => {
    const rights = resolve({ paidPackage: paid("premium") });
    const d = authorizeOperation(
      subject(rights, { rightsAsOf: new Date(NOW.getTime() + 60_000) }),
      requestFor("crm.deal.read"),
      { now: NOW },
    );
    expect(d).toMatchObject({
      outcome: "deny",
      reason: "rights_not_effective",
    });
  });

  it("direito velho demais é recusado; o limite é configurável", () => {
    const rights = resolve();
    const old = new Date(NOW.getTime() - 10 * 60_000);
    expect(
      authorizeOperation(
        subject(rights, { rightsAsOf: old }),
        requestFor("crm.deal.read"),
        { now: NOW },
      ),
    ).toMatchObject({ outcome: "deny", reason: "rights_stale" });
    expect(
      authorizeOperation(
        subject(rights, { rightsAsOf: old }),
        requestFor("crm.deal.read"),
        { now: NOW, maxRightsAgeMs: 15 * 60_000 },
      ).outcome,
    ).toBe("allow");
  });
});

describe("flags técnicas", () => {
  const flagged = (flag: TechnicalModuleFlag) =>
    resolve({ technicalFlags: { "flow.crm": flag } });

  it("block_create corta crescimento, não leitura nem edição", () => {
    const rights = flagged("block_create");
    expect(dealCreate(rights, 0)).toMatchObject({
      outcome: "deny",
      reason: "technical_block",
    });
    expect(decide(rights, "crm.contact.create").reason).toBe("technical_block");
    expect(decide(rights, "crm.deal.read").outcome).toBe("allow");
    expect(decide(rights, "crm.deal.update").outcome).toBe("allow");
  });

  it("emergency corta também leitura e exportação", () => {
    const rights = flagged("emergency");
    for (const key of [
      "crm.deal.read",
      "crm.deal.export",
      "crm.deal.update",
      "crm.deal.delete",
    ] as const) {
      expect(decide(rights, key)).toMatchObject({
        outcome: "deny",
        reason: "technical_emergency",
      });
    }
  });
});

describe("dados ausentes, inválidos e limites", () => {
  const free = resolve();
  const req = (over: Partial<OperationRequest>): OperationRequest => ({
    module: "flow.crm",
    kind: "create",
    metric: "openDeals",
    usage: used("openDeals", 0),
    ...over,
  });
  const run = (r: OperationRequest, rights: EffectiveRights | null = free) =>
    authorizeOperation(subject(rights), r, { now: NOW });

  it("limites no ponto exato: cabe até o teto, não passa dele", () => {
    expect(run(req({ usage: used("openDeals", 9) })).outcome).toBe("allow");
    expect(run(req({ usage: used("openDeals", 10) })).outcome).toBe("deny");
    expect(run(req({ delta: 2, usage: used("openDeals", 9) })).reason).toBe(
      "quota_exceeded",
    );
    expect(run(req({ delta: 10, usage: used("openDeals", 0) })).outcome).toBe(
      "allow",
    );
  });

  it("métrica ausente nos limites do módulo falha seguro (não é ilimitada)", () => {
    expect(
      run(req({ metric: "inexistente", usage: used("inexistente", 0) })),
    ).toMatchObject({ outcome: "deny", reason: "quota_missing" });
  });

  it.each([
    ["negativo", -1],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["fracionário", 2.5],
  ])("teto %s no direito é recusado (quota_invalid)", (_nome, cap) => {
    const rights: EffectiveRights = {
      ...free,
      modules: free.modules.map((m) =>
        m.moduleKey === "flow.crm"
          ? { ...m, limits: { ...m.limits, openDeals: cap } }
          : m,
      ),
    };
    expect(run(req({}), rights)).toMatchObject({
      outcome: "deny",
      reason: "quota_invalid",
    });
  });

  it("consumo ausente, forjado, de outra métrica ou inválido é recusado", () => {
    expect(run(req({ usage: undefined })).reason).toBe("usage_unavailable");
    // O que vem do navegador (JSON) não carrega a marca de confiança.
    const forjado = JSON.parse(
      '{"metric":"openDeals","value":0,"source":"db_count"}',
    ) as TrustedUsage;
    expect(run(req({ usage: forjado })).reason).toBe("usage_invalid");
    expect(run(req({ usage: used("users", 0) })).reason).toBe("usage_invalid");
    expect(run(req({ usage: used("openDeals", -3) })).reason).toBe(
      "usage_invalid",
    );
    expect(run(req({ usage: used("openDeals", 1.5) })).reason).toBe(
      "usage_invalid",
    );
    expect(run(req({ usage: used("openDeals", Number.NaN) })).reason).toBe(
      "usage_invalid",
    );
  });

  it.each([0, -1, 1.5, Number.NaN])("delta %s é pedido inválido", (delta) => {
    expect(run(req({ delta }))).toMatchObject({
      outcome: "deny",
      reason: "invalid_request",
    });
  });

  it("pedido malformado nunca lança: vira deny", () => {
    const bad: unknown[] = [
      null,
      {},
      { module: "", kind: "create" },
      { module: "flow.crm", kind: "explode" },
      { module: "flow.crm", kind: "read", metric: "openDeals" },
      { module: "flow.crm", kind: "create", delta: 1 },
      { module: 42, kind: "read" },
    ];
    for (const b of bad) {
      expect(run(b as OperationRequest)).toMatchObject({
        outcome: "deny",
        reason: "invalid_request",
      });
    }
  });

  it("direito ausente, de outra organização ou sem o módulo é recusado", () => {
    expect(run(req({}), null).reason).toBe("rights_unavailable");
    const alheio = resolve({ organizationId: OTHER });
    expect(run(req({}), alheio).reason).toBe("scope_mismatch");
    expect(
      run(req({ module: "flow.inexistente", metric: undefined })).reason,
    ).toBe("no_module");
    expect(
      authorizeOperation(
        subject(free, { rightsAsOf: new Date(Number.NaN) }),
        req({}),
        { now: NOW },
      ).reason,
    ).toBe("rights_unavailable");
  });

  it("a auditoria carrega só dados mínimos", () => {
    const d = run(req({ usage: used("openDeals", 10) }));
    expect(Object.keys(d.audit).sort()).toEqual(
      [
        "access",
        "delta",
        "kind",
        "limit",
        "metric",
        "module",
        "organizationId",
        "sources",
        "used",
      ].sort(),
    );
  });
});

describe("agência", () => {
  it("é isenta e o direito SaaS nem é lido", () => {
    const d = authorizeOperation(
      { kind: "agency" },
      { module: "flow.qualquer", kind: "create", metric: "openDeals" },
      { now: NOW },
    );
    expect(d).toMatchObject({ outcome: "allow", reason: "agency_exempt" });
    expect(d.audit.organizationId).toBeNull();
  });
});

describe("compatibilidade com o resolvedor", () => {
  const standings: PaidStanding[] = [
    "active",
    "read_only",
    "suspended",
    "ended",
    "refunded",
  ];
  const cases = [
    resolve(),
    ...standings.flatMap((s) =>
      (["plus", "premium"] as const).map((p) =>
        resolve({ paidPackage: paid(p, s) }),
      ),
    ),
    resolve({ endedPaidPackage: "plus" }),
    resolve({ technicalFlags: { "flow.crm": "block_create" } }),
    resolve({ technicalFlags: { "flow.crm": "emergency" } }),
  ];

  it("leitura e exportação seguem canRead/canExport do resolvedor", () => {
    for (const rights of cases) {
      for (const m of rights.modules) {
        for (const kind of ["read", "export"] as const) {
          const d = authorizeOperation(
            subject(rights),
            { module: m.moduleKey, kind },
            { now: NOW },
          );
          const expected = kind === "read" ? m.canRead : m.canExport;
          expect(d.outcome === "allow", `${m.moduleKey} ${kind}`).toBe(
            expected,
          );
        }
      }
    }
  });

  it("criar sem métrica segue access + write + flag do resolvedor", () => {
    for (const rights of cases) {
      for (const m of rights.modules) {
        const d = authorizeOperation(
          subject(rights),
          { module: m.moduleKey, kind: "create" },
          { now: NOW },
        );
        const expected =
          m.access === "operate" && m.write && !m.killedByFlag && m.canRead;
        expect(d.outcome === "allow", `${m.moduleKey}`).toBe(expected);
      }
    }
  });
});
