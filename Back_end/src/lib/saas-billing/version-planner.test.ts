import { describe, expect, it } from "vitest";
import type { CatalogModule } from "../saas-catalog/types";
import {
  planVersionTransition,
  type PlannerInput,
  type PlannerSubscription,
} from "./version-planner";

const NOW = new Date("2032-03-10T12:00:00.000Z");
const END = new Date("2032-04-10T03:00:00.000Z");
const END_AFTER_OPEN = new Date("2032-05-10T03:00:00.000Z");

const mod = (key: string, limits: Record<string, number>): CatalogModule => ({
  key,
  features: ["f"],
  write: true,
  limits,
});

type Addons = NonNullable<
  NonNullable<PlannerInput["from"]["pricing"]>["addons"]
>;

function snapshot(
  options: {
    plus?: number | null;
    premium?: number | null;
    addons?: Addons | null;
    priced?: boolean;
    processos?: number;
    extraModule?: boolean;
  } = {},
): PlannerInput["from"] {
  const packages: Record<string, { monthlyCents: number }> = {};
  if (options.plus !== null) {
    packages.plus = { monthlyCents: options.plus ?? 1000 };
  }
  if (options.premium !== null) {
    packages.premium = { monthlyCents: options.premium ?? 3000 };
  }
  const processos = mod("erp.processos", {
    openCases: options.processos ?? 100,
  });
  return {
    packages: {
      free: [mod("erp.processos", { openCases: 10 })],
      plus: [processos],
      premium: [
        processos,
        ...(options.extraModule === false
          ? []
          : [mod("erp.premium_only", { items: 5 })]),
      ],
    },
    ...(options.priced === false
      ? {}
      : {
          pricing: {
            stage: "internal_test" as const,
            currency: "BRL" as const,
            packages,
            ...(options.addons === null
              ? {}
              : {
                  addons: options.addons ?? {
                    extra_cases: {
                      stack: "add" as const,
                      moduleKey: "erp.processos",
                      metric: "openCases",
                      amount: 50,
                      monthlyCents: 500,
                      packages: ["plus", "premium"] as ("plus" | "premium")[],
                    },
                  },
                }),
          },
        }),
  };
}

function subscription(
  patch: Partial<PlannerSubscription> = {},
): PlannerSubscription {
  return {
    status: "active",
    packageCode: "plus",
    pendingPackageCode: null,
    billingCycle: "monthly",
    currentPeriodEnd: END,
    openChargePeriodEnd: null,
    addons: [],
    ...patch,
  };
}

function input(patch: Partial<PlannerInput> = {}): PlannerInput {
  return {
    now: NOW,
    organizationId: "org-1",
    productId: "prod-1",
    fromVersionId: "v1",
    toVersionId: "v2",
    from: snapshot(),
    to: snapshot(),
    toReleased: true,
    subscriptionId: "sub-1",
    subscription: subscription(),
    promotionEndsAt: null,
    promotionForfeited: false,
    simulatedGrants: 0,
    ...patch,
  };
}

const codes = (result: ReturnType<typeof planVersionTransition>) =>
  result.blockers.map((blocker) => blocker.code);

describe("planejador de transição: caso base", () => {
  it("mesmo preço: pode agendar, sem consentimento, na virada do período", () => {
    const plan = planVersionTransition(input());
    expect(plan).toMatchObject({
      canSchedule: true,
      requiresConsent: false,
      effective: { kind: "next_period", at: END, shifted: false },
      price: { currentCents: 1000, nextCents: 1000, increase: false },
    });
    expect(plan.quoteHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("não escreve nem muda a entrada (objetos congelados)", () => {
    const frozen = input();
    const deep = (value: unknown): void => {
      if (value && typeof value === "object" && !Object.isFrozen(value)) {
        Object.freeze(value);
        Object.values(value).forEach(deep);
      }
    };
    deep(frozen);
    expect(() => planVersionTransition(frozen)).not.toThrow();
  });

  it("é determinístico e o hash muda com o que o titular aceita", () => {
    const a = planVersionTransition(input());
    expect(planVersionTransition(input()).quoteHash).toBe(a.quoteHash);
    const higher = planVersionTransition(
      input({ to: snapshot({ plus: 1200 }) }),
    );
    expect(higher.quoteHash).not.toBe(a.quoteHash);
    expect(
      planVersionTransition(input({ organizationId: "org-2" })).quoteHash,
    ).not.toBe(a.quoteHash);
    expect(
      planVersionTransition(input({ toVersionId: "v9" })).quoteHash,
    ).not.toBe(a.quoteHash);
  });
});

describe("D29: preço maior exige consentimento; igual ou menor não", () => {
  it.each([
    [1200, true],
    [1001, true],
    [1000, false],
    [900, false],
  ])("destino com Plus a %i centavos → consentimento %s", (plus, needs) => {
    const plan = planVersionTransition(input({ to: snapshot({ plus }) }));
    expect(plan.requiresConsent).toBe(needs);
    expect(plan.price).toMatchObject({
      currentCents: 1000,
      nextCents: plus,
      increase: needs,
    });
    expect(plan.canSchedule).toBe(true);
  });

  it("compara o total da próxima cobrança, com o complemento, no pacote agendado", () => {
    const sub = subscription({
      packageCode: "plus",
      pendingPackageCode: "premium",
      addons: [{ addonKey: "extra_cases", status: "active" }],
    });
    const plan = planVersionTransition(
      input({ subscription: sub, to: snapshot({ premium: 3000, plus: 5000 }) }),
    );
    // o pacote que será cobrado é o Premium (agendado): 3000 + 500
    expect(plan.price).toMatchObject({ currentCents: 3500, nextCents: 3500 });
    expect(plan.requiresConsent).toBe(false);
    // complemento com remoção agendada já não entra na conta
    const removing = planVersionTransition(
      input({
        subscription: subscription({
          addons: [{ addonKey: "extra_cases", status: "removal_scheduled" }],
        }),
      }),
    );
    expect(removing.price?.currentCents).toBe(1000);
  });
});

describe("D30: promoção ativa impede a transição", () => {
  const FREE = { subscriptionId: null, subscription: null };
  it("bloqueia dentro da janela e libera depois", () => {
    const during = planVersionTransition(
      input({ ...FREE, promotionEndsAt: new Date("2032-04-01T00:00:00Z") }),
    );
    expect(codes(during)).toEqual(["promotion_active"]);
    expect(during.canSchedule).toBe(false);
    const after = planVersionTransition(
      input({ ...FREE, promotionEndsAt: new Date("2032-03-01T00:00:00Z") }),
    );
    expect(after.canSchedule).toBe(true);
    expect(after.effective).toEqual({
      kind: "immediate",
      at: null,
      shifted: false,
    });
    expect(after.price).toBeNull();
    expect(after.requiresConsent).toBe(false);
  });

  it("promoção encerrada por ativação paga (D25) não bloqueia", () => {
    const plan = planVersionTransition(
      input({
        promotionEndsAt: new Date("2032-04-01T00:00:00Z"),
        promotionForfeited: true,
      }),
    );
    expect(codes(plan)).not.toContain("promotion_active");
  });
});

describe("D31: pacote ou complemento que não cabe bloqueia", () => {
  it("pacote sem preço no destino", () => {
    const plan = planVersionTransition(
      input({
        subscription: subscription({ packageCode: "premium" }),
        to: snapshot({ premium: null }),
      }),
    );
    expect(codes(plan)).toEqual(["package_removed"]);
    expect(plan.price).toBeNull();
  });

  it("o pacote AGENDADO é que precisa existir no destino", () => {
    const plan = planVersionTransition(
      input({
        subscription: subscription({ pendingPackageCode: "premium" }),
        to: snapshot({ premium: null }),
      }),
    );
    expect(codes(plan)).toEqual(["package_removed"]);
  });

  it("destino sem preço algum", () => {
    expect(
      codes(planVersionTransition(input({ to: snapshot({ priced: false }) }))),
    ).toEqual(["destination_unpriced"]);
  });

  const withAddon = subscription({
    addons: [{ addonKey: "extra_cases", status: "active" }],
  });
  it("complemento removido, incompatível ou sem preço no ciclo", () => {
    expect(
      codes(
        planVersionTransition(
          input({ subscription: withAddon, to: snapshot({ addons: {} }) }),
        ),
      ),
    ).toEqual(["addon_removed"]);
    expect(
      codes(
        planVersionTransition(
          input({
            subscription: withAddon,
            to: snapshot({
              addons: {
                extra_cases: {
                  stack: "add",
                  moduleKey: "erp.processos",
                  metric: "openCases",
                  amount: 50,
                  monthlyCents: 500,
                  packages: ["premium"],
                },
              },
            }),
          }),
        ),
      ),
    ).toEqual(["addon_incompatible"]);
    expect(
      codes(
        planVersionTransition(
          input({
            subscription: { ...withAddon, billingCycle: "yearly" },
            from: snapshot({ addons: null }),
            to: snapshot(),
          }),
        ),
      ),
    ).toContain("addon_unpriced");
  });

  it("complemento agendado também conta; o que está saindo, não", () => {
    const scheduled = subscription({
      addons: [{ addonKey: "extra_cases", status: "scheduled" }],
    });
    expect(
      codes(
        planVersionTransition(
          input({ subscription: scheduled, to: snapshot({ addons: {} }) }),
        ),
      ),
    ).toEqual(["addon_removed"]);
    const leaving = subscription({
      addons: [{ addonKey: "extra_cases", status: "removal_scheduled" }],
    });
    expect(
      planVersionTransition(
        input({ subscription: leaving, to: snapshot({ addons: {} }) }),
      ).canSchedule,
    ).toBe(true);
  });
});

describe("assinatura fora de condição e demais bloqueios", () => {
  it.each([
    "pending_payment",
    "past_due",
    "read_only",
    "suspended",
    "cancel_at_period_end",
  ])("assinatura %s bloqueia", (status) => {
    expect(
      codes(
        planVersionTransition(
          input({ subscription: subscription({ status }) }),
        ),
      ),
    ).toContain("subscription_not_active");
  });

  it("período já vencido (job ainda não processou) bloqueia", () => {
    expect(
      codes(
        planVersionTransition(input({ now: new Date("2032-04-11T00:00:00Z") })),
      ),
    ).toEqual(["subscription_period_elapsed"]);
  });

  it("mesma versão, destino não liberado e concessões simuladas", () => {
    expect(
      codes(planVersionTransition(input({ toVersionId: "v1" }))),
    ).toContain("same_version");
    expect(codes(planVersionTransition(input({ toReleased: false })))).toEqual([
      "destination_not_released",
    ]);
    expect(codes(planVersionTransition(input({ simulatedGrants: 2 })))).toEqual(
      ["simulated_grants_present"],
    );
  });
});

describe("cobrança do próximo período já aberta desloca a transição", () => {
  it("a data passa para o fim da cobrança aberta; o valor aberto não é tocado", () => {
    const plan = planVersionTransition(
      input({
        subscription: subscription({ openChargePeriodEnd: END_AFTER_OPEN }),
      }),
    );
    expect(plan.effective).toEqual({
      kind: "next_period",
      at: END_AFTER_OPEN,
      shifted: true,
    });
    expect(plan.canSchedule).toBe(true);
    // o preço comparado é o da versão, nunca o da cobrança aberta
    expect(plan.price?.currentCents).toBe(1000);
  });
});

describe("D2: o que sai da oferta vira aviso, não bloqueio", () => {
  it("módulo removido, limite reduzido e métrica removida", () => {
    const plan = planVersionTransition(
      input({
        subscription: subscription({ packageCode: "premium" }),
        from: snapshot({ processos: 100 }),
        to: snapshot({ processos: 80, extraModule: false }),
      }),
    );
    expect(plan.canSchedule).toBe(true);
    expect(plan.legacyModules).toEqual(["erp.premium_only"]);
    const kinds = plan.notices.map((notice) => notice.code).sort();
    expect(kinds).toEqual(["limit_lowered", "module_removed"]);
    expect(plan.notices.find((n) => n.code === "limit_lowered")?.detail).toBe(
      "erp.processos.openCases: 100 → 80",
    );

    const dropped = planVersionTransition(
      input({
        from: snapshot(),
        to: {
          ...snapshot(),
          packages: {
            ...snapshot().packages,
            plus: [mod("erp.processos", {})],
          },
        },
      }),
    );
    expect(dropped.notices).toEqual([
      { code: "metric_removed", detail: "erp.processos.openCases" },
    ]);
  });
});

describe("hash v2 e preço de origem", () => {
  it("pacote, ciclo e composição de complementos entram no hash mesmo com o mesmo total", () => {
    // mesmo total (1000 → 1000), pacotes diferentes
    const flat = snapshot({ plus: 1000, premium: 1000 });
    const plus = planVersionTransition(
      input({ from: flat, to: flat, subscription: subscription() }),
    );
    const premium = planVersionTransition(
      input({
        from: flat,
        to: flat,
        subscription: subscription({ packageCode: "premium" }),
      }),
    );
    expect(plus.price).toEqual(premium.price);
    expect(plus.quoteHash).not.toBe(premium.quoteHash);

    // mesmo total (1500): plus 1000 + complemento 500 × plus 1500 sem complemento
    const withAddon = planVersionTransition(
      input({
        subscription: subscription({
          addons: [{ addonKey: "extra_cases", status: "active" }],
        }),
      }),
    );
    const bundled = snapshot({ plus: 1500 });
    const withoutAddon = planVersionTransition(
      input({ from: bundled, to: bundled }),
    );
    expect(withAddon.price?.nextCents).toBe(1500);
    expect(withoutAddon.price?.nextCents).toBe(1500);
    expect(withAddon.quoteHash).not.toBe(withoutAddon.quoteHash);

    // mesmo valor no ciclo anual e no mensal
    const yearly = snapshot();
    const plusPrice = yearly.pricing!.packages.plus!;
    plusPrice.yearlyCents = 1000;
    const monthlyPlan = planVersionTransition(
      input({ from: yearly, to: yearly }),
    );
    const yearlyPlan = planVersionTransition(
      input({
        from: yearly,
        to: yearly,
        subscription: subscription({ billingCycle: "yearly" }),
      }),
    );
    expect(monthlyPlan.price).toEqual(yearlyPlan.price);
    expect(monthlyPlan.quoteHash).not.toBe(yearlyPlan.quoteHash);
  });

  it("sem preço de origem não há comparação: bloqueia em vez de seguir sem aumento", () => {
    for (const from of [
      snapshot({ plus: null }),
      snapshot({ priced: false }),
    ]) {
      const plan = planVersionTransition(input({ from }));
      expect(codes(plan)).toContain("source_unpriced");
      expect(plan.canSchedule).toBe(false);
      expect(plan.price).toBeNull();
    }
  });
});
