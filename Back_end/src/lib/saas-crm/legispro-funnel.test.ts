import { describe, expect, it } from "vitest";
import type { TrialPolicy } from "../saas-catalog/trial-policy";
import {
  commercialAttribution,
  projectLegisproFunnel,
  trialWindow,
  type LegisproFunnelFacts,
} from "./legispro-funnel";

const start = new Date("2026-12-01T12:00:00.000Z");
const day = (n: number) => new Date(start.getTime() + n * 24 * 60 * 60 * 1000);

const openPolicy: TrialPolicy = {
  enabled: true,
  durationDays: null,
  source: "default",
};

function facts(over: Partial<LegisproFunnelFacts> = {}): LegisproFunnelFacts {
  return {
    now: start,
    source: "server",
    provisioned: false,
    exempt: false,
    subscriptions: [],
    assignments: [],
    trialEndsAt: null,
    trialUsed: false,
    everPaid: false,
    paymentOverdueSince: null,
    cancelRequestedAt: null,
    loginKnown: true,
    lastLoginAt: null,
    boundSince: start,
    onboardingAbandoned: false,
    inUse: false,
    unsubscribed: false,
    attribution: {},
    ...over,
  };
}

describe("ciclo do teste do LegisPro", () => {
  it("ativa pelos dias da oferta, expira na data calculada e não fixa 7", () => {
    const offer = trialWindow(openPolicy, 90, start);
    expect(offer.days).toBe(90);
    expect(offer.endsAt?.toISOString()).toBe("2027-03-01T12:00:00.000Z");

    const capped = trialWindow(
      { enabled: true, durationDays: 7, source: "policy" },
      90,
      start,
    );
    expect(capped.days).toBe(7);
    expect(
      trialWindow(
        { enabled: true, durationDays: 120, source: "policy" },
        90,
        start,
      ).days,
    ).toBe(90);
    expect(
      trialWindow(
        { enabled: false, durationDays: 90, source: "policy" },
        90,
        start,
      ),
    ).toEqual({ days: 0, endsAt: null });
  });
});

describe("funil comercial sem pipeline novo", () => {
  it("percorre cadastro, teste, checkout, pagamento simulado e assinatura", () => {
    const trialEnds = trialWindow(openPolicy, 90, start).endsAt!;

    const started = projectLegisproFunnel(facts());
    expect(started.moment).toBe("cadastro_iniciado");
    expect(started.stage).toBe("saas_cadastro");
    expect(started.email).toBe("held");

    const unused = projectLegisproFunnel(
      facts({
        provisioned: true,
        trialEndsAt: trialEnds,
        trialUsed: false,
        now: day(2),
      }),
    );
    expect(unused.moment).toBe("trial_sem_uso");
    expect(unused.stage).toBe("saas_free_ativo");
    expect(unused.recovery).not.toContain("TRIAL_ENDED");

    const using = projectLegisproFunnel(
      facts({
        provisioned: true,
        trialEndsAt: trialEnds,
        trialUsed: true,
        inUse: true,
        lastLoginAt: day(3),
        now: day(10),
      }),
    );
    expect(using.moment).toBe("trial_ativo");
    expect(using.stage).toBe("saas_free_ativo");

    const checkout = projectLegisproFunnel(
      facts({
        provisioned: false,
        subscriptions: [
          {
            status: "pending_payment",
            packageCode: "plus",
            createdAt: day(20),
          },
        ],
        now: day(20),
      }),
    );
    expect(checkout.moment).toBe("checkout");
    expect(checkout.stage).toBe("saas_cadastro");

    const paying = projectLegisproFunnel(
      facts({
        provisioned: true,
        trialEndsAt: trialEnds,
        subscriptions: [
          {
            status: "pending_payment",
            packageCode: "plus",
            createdAt: day(21),
          },
        ],
        now: day(21),
      }),
    );
    expect(paying.moment).toBe("pagamento");
    expect(paying.stage).toBe("saas_free_ativo");

    const signed = projectLegisproFunnel(
      facts({
        provisioned: true,
        trialEndsAt: trialEnds,
        everPaid: true,
        inUse: true,
        subscriptions: [
          { status: "active", packageCode: "plus", createdAt: day(22) },
        ],
        now: day(22),
      }),
    );
    expect(signed.moment).toBe("assinatura");
    expect(signed.stage).toBe("saas_plus");
    expect(signed.recovery).toEqual([]);
    expect(signed.cancelAutomations).toBe("assinatura");
    expect(signed.email).toBe("held");
  });

  it("evento do navegador não libera assinatura nem cria recuperação", () => {
    const forged = projectLegisproFunnel(
      facts({
        source: "frontend",
        provisioned: true,
        everPaid: true,
        subscriptions: [
          { status: "active", packageCode: "premium", createdAt: start },
        ],
        attribution: {
          planInterest: "premium",
          processo: "0001234-55.2024.8.26.0100",
        },
      }),
    );
    expect(forged.stage).toBeNull();
    expect(forged.moment).toBe("cadastro_iniciado");
    expect(forged.recovery).toEqual([]);
    expect(forged.attribution).toEqual({ planInterest: "premium" });
  });

  it("descadastro cancela a automação e a expiração pede recuperação sem e-mail", () => {
    const expired = projectLegisproFunnel(
      facts({
        provisioned: true,
        trialEndsAt: day(7),
        now: day(8),
        boundSince: start,
      }),
    );
    expect(expired.moment).toBe("recuperacao");
    expect(expired.recovery).toContain("TRIAL_ENDED");
    expect(expired.email).toBe("held");

    const optedOut = projectLegisproFunnel(
      facts({
        provisioned: true,
        trialEndsAt: day(7),
        now: day(8),
        unsubscribed: true,
      }),
    );
    expect(optedOut.recovery).toEqual([]);
    expect(optedOut.cancelAutomations).toBe("descadastro");
  });

  it("é idempotente e não guarda dado processual na atribuição", () => {
    const input = facts({
      attribution: {
        utmSource: "instagram",
        utmCampaign: "teste",
        planInterest: "plus",
        lastAccessAt: "2026-12-02",
        cnj: "0001234-55.2024.8.26.0100",
        cliente: "Maria",
        usage: { acessos: 3, processos: 12, oab: 1 },
      },
    });
    expect(projectLegisproFunnel(input)).toEqual(projectLegisproFunnel(input));
    expect(commercialAttribution(input.attribution)).toEqual({
      utmSource: "instagram",
      utmCampaign: "teste",
      planInterest: "plus",
      lastAccessAt: "2026-12-02",
      "usage.acessos": 3,
    });
  });
});
