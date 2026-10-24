import { describe, expect, it } from "vitest";
import { addMonthsToDateKey } from "./initial-charge";
import {
  assertDownPaymentFeasible,
  INITIAL_CHARGE_DUE_DAYS,
  InitialChargeError,
  resolveInitialCharge,
  resolveRecurringAmountCents,
  type AcceptedBillingSnapshot,
} from "./initial-charge";
import type { CommercialTermsV2 } from "./commercial-terms";
import type { ProposalItem } from "./types";

const NOW = new Date("2026-10-22T15:00:00.000Z"); // 12h em São Paulo
const CTX = { now: NOW, timeZone: "America/Sao_Paulo", title: "Projeto Alfa" };

function oneTime(price: number, name = "Projeto"): ProposalItem {
  return {
    kind: "service",
    refId: `svc-${name}`,
    name,
    price,
    billingType: "ONE_TIME",
  };
}
function recurring(price: number, setupPrice?: number): ProposalItem {
  return {
    kind: "service",
    refId: "svc-rec",
    name: "Mensalidade",
    price,
    billingType: "RECURRING",
    recurrence: "MONTHLY",
    setupPrice: setupPrice ?? null,
  };
}

function terms(
  extra: Partial<CommercialTermsV2> = {},
  pixBps = 500,
): CommercialTermsV2 {
  return {
    version: 2,
    paymentMethods: {
      pix: { enabled: true, discountBps: pixBps },
      creditCard: { enabled: true, maxInstallments: 12 },
      boleto: { enabled: true },
    },
    ...extra,
  };
}

function snap(
  items: ProposalItem[],
  t: CommercialTermsV2 | null = null,
  discountPercent: number | null = null,
): AcceptedBillingSnapshot {
  return { items, discountPercent, commercialTermsSnapshot: t };
}

describe("resolveInitialCharge", () => {
  it("avulso: cobra o valor cheio no ACEITE, vence em 3 dias, sem saldo", () => {
    const r = resolveInitialCharge(snap([oneTime(900)]), "boleto", CTX);
    expect(r.kind).toBe("INITIAL_CHARGE");
    if (r.kind !== "INITIAL_CHARGE") return;
    expect(r.moment).toBe("ACCEPTANCE");
    expect(r.amountCents).toBe(90_000);
    expect(r.followUps).toEqual([]);
    expect(r.description).toBe("Projeto Alfa");
    expect(r.dueAt.toISOString()).toBe("2026-10-25T00:00:00.000Z");
    expect(INITIAL_CHARGE_DUE_DAYS).toBe(3);
  });

  it("dois setups/avulsos: uma única cobrança agregada", () => {
    const r = resolveInitialCharge(
      snap([oneTime(900, "A"), oneTime(300, "B")]),
      null,
      CTX,
    );
    expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(120_000);
  });

  it("desconto da proposta vem do snapshot (percentual)", () => {
    const r = resolveInitialCharge(snap([oneTime(1000)], null, 10), null, CTX);
    expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(90_000);
  });

  it("recorrente puro: sem setup → NONE (mensalidade fica no motor recorrente)", () => {
    expect(resolveInitialCharge(snap([recurring(500)]), "pix", CTX)).toEqual({
      kind: "NONE",
    });
    expect(resolveRecurringAmountCents(snap([recurring(500)]), null)).toBe(
      50_000,
    );
  });

  it("híbrido: setup R$900 + mensal R$500 → cobra R$900 na ASSINATURA, não R$500", () => {
    const r = resolveInitialCharge(snap([recurring(500, 900)]), null, CTX);
    expect(r.kind).toBe("INITIAL_CHARGE");
    if (r.kind !== "INITIAL_CHARGE") return;
    expect(r.moment).toBe("SIGNATURE");
    expect(r.amountCents).toBe(90_000);
    expect(r.description).toBe("Projeto Alfa — Implantação");
    expect(r.followUps).toEqual([]);
  });

  it("recorrente + avulso misturados: avulso é a cobrança inicial (assinatura)", () => {
    const r = resolveInitialCharge(
      snap([recurring(500), oneTime(700)]),
      null,
      CTX,
    );
    expect(r.kind === "INITIAL_CHARGE" && r.moment).toBe("SIGNATURE");
    expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(70_000);
  });

  it("sem valor devido → NONE", () => {
    expect(resolveInitialCharge(snap([oneTime(0)]), null, CTX).kind).toBe(
      "NONE",
    );
  });

  describe("entrada", () => {
    it("percentual 50% de R$2.000 → entrada R$1.000 + saldo R$1.000 no prazo declarado", () => {
      const r = resolveInitialCharge(
        snap(
          [oneTime(2000)],
          terms({
            downPayment: {
              mode: "PERCENTAGE",
              percentBps: 5000,
              balanceDueDays: 30,
            },
          }),
        ),
        "boleto",
        CTX,
      );
      expect(r.kind).toBe("INITIAL_CHARGE");
      if (r.kind !== "INITIAL_CHARGE") return;
      expect(r.amountCents).toBe(100_000);
      expect(r.components).toEqual([{ kind: "DOWN_PAYMENT", cents: 100_000 }]);
      expect(r.description).toBe("Projeto Alfa — Entrada");
      expect(r.followUps[0]?.amountCents).toBe(100_000);
      expect(r.followUps[0]?.dueAt.toISOString()).toBe(
        "2026-11-21T00:00:00.000Z",
      );
      expect(r.followUps[0]?.description).toBe("Projeto Alfa — Saldo");
    });

    it("fixa R$600 de R$2.000 → entrada 600 + saldo 1.400", () => {
      const r = resolveInitialCharge(
        snap(
          [oneTime(2000)],
          terms({
            downPayment: {
              mode: "FIXED",
              fixedCents: 60_000,
              balanceDueDays: 15,
            },
          }),
        ),
        null,
        CTX,
      );
      expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(60_000);
      expect(r.kind === "INITIAL_CHARGE" && r.followUps[0]?.amountCents).toBe(
        140_000,
      );
    });

    it("entrada de 100% não gera saldo e não exige prazo", () => {
      const r = resolveInitialCharge(
        snap(
          [oneTime(500)],
          terms({ downPayment: { mode: "PERCENTAGE", percentBps: 10_000 } }),
        ),
        null,
        CTX,
      );
      expect(r.kind === "INITIAL_CHARGE" && r.followUps).toEqual([]);
      expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(50_000);
    });

    it("entrada maior que o elegível é recusada", () => {
      expect(() =>
        resolveInitialCharge(
          snap(
            [oneTime(500)],
            terms({
              downPayment: {
                mode: "FIXED",
                fixedCents: 50_001,
                balanceDueDays: 10,
              },
            }),
          ),
          null,
          CTX,
        ),
      ).toThrow(InitialChargeError);
    });

    it("saldo sem prazo declarado é recusado (prazo não é inventado)", () => {
      expect(() =>
        assertDownPaymentFeasible(
          [oneTime(500)],
          null,
          terms({ downPayment: { mode: "FIXED", fixedCents: 10_000 } }),
        ),
      ).toThrow(/dias vence o saldo/);
    });

    it("entrada sem setup/avulso na proposta é recusada", () => {
      expect(() =>
        assertDownPaymentFeasible(
          [recurring(500)],
          null,
          terms({
            downPayment: {
              mode: "FIXED",
              fixedCents: 10_000,
              balanceDueDays: 10,
            },
          }),
        ),
      ).toThrow(InitialChargeError);
    });

    it("sem downPayment (snapshot v2 antigo) = sem entrada", () => {
      const r = resolveInitialCharge(snap([oneTime(500)], terms()), null, CTX);
      expect(r.kind === "INITIAL_CHARGE" && r.followUps).toEqual([]);
      expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(50_000);
    });
  });

  describe("desconto Pix (D6)", () => {
    const items = [oneTime(1000)];
    it("Pix aplica o discountBps do snapshot", () => {
      const r = resolveInitialCharge(snap(items, terms({}, 1000)), "pix", CTX);
      expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(90_000);
    });
    it("cartão e boleto NÃO recebem o desconto Pix", () => {
      for (const m of ["credit_card", "debit_card", "boleto", null]) {
        const r = resolveInitialCharge(snap(items, terms({}, 1000)), m, CTX);
        expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(100_000);
      }
    });
    it("v1 (sem snapshot): não há desconto Pix em nenhum método", () => {
      const pix = resolveInitialCharge(snap(items), "pix", CTX);
      expect(pix.kind === "INITIAL_CHARGE" && pix.amountCents).toBe(100_000);
      const card = resolveInitialCharge(snap(items), "credit_card", CTX);
      expect(card.kind === "INITIAL_CHARGE" && card.amountCents).toBe(100_000);
    });
    it("Pix desabilitado no snapshot: sem desconto", () => {
      const t = terms({}, 1000);
      t.paymentMethods.pix.enabled = false;
      const r = resolveInitialCharge(snap(items, t), "pix", CTX);
      expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(100_000);
    });
    it("desconto Pix incide na entrada e no saldo", () => {
      const r = resolveInitialCharge(
        snap(
          items,
          terms(
            {
              downPayment: {
                mode: "PERCENTAGE",
                percentBps: 5000,
                balanceDueDays: 10,
              },
            },
            1000,
          ),
        ),
        "pix",
        CTX,
      );
      expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(45_000);
      expect(r.kind === "INITIAL_CHARGE" && r.followUps[0]?.amountCents).toBe(
        45_000,
      );
    });
  });

  describe("setup parcelado (plano v2)", () => {
    const parcelado = (
      items: ProposalItem[],
      count: number,
      cadence = 1,
      t: CommercialTermsV2 | null = terms({}, 1000),
    ): AcceptedBillingSnapshot => ({
      ...snap(items, t),
      setupInstallmentCount: count,
      setupInstallmentCadenceMonths: cadence,
    });
    const total = (r: ReturnType<typeof resolveInitialCharge>) =>
      r.kind === "INITIAL_CHARGE"
        ? r.amountCents + r.followUps.reduce((a, f) => a + f.amountCents, 0)
        : 0;

    it("1x: cobra o setup inteiro, sem parcelas seguintes", () => {
      const r = resolveInitialCharge(
        parcelado([oneTime(900)], 1),
        "boleto",
        CTX,
      );
      expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(90_000);
      expect(r.kind === "INITIAL_CHARGE" && r.followUps).toEqual([]);
    });

    it("2x: a inicial é a 1ª parcela; a 2ª segue a cadência do plano", () => {
      const r = resolveInitialCharge(
        parcelado([oneTime(1000)], 2, 1),
        "boleto",
        CTX,
      );
      expect(r.kind).toBe("INITIAL_CHARGE");
      if (r.kind !== "INITIAL_CHARGE") return;
      expect(r.amountCents).toBe(50_000);
      expect(r.description).toBe("Projeto Alfa — Parcela 1/2");
      expect(r.followUps).toHaveLength(1);
      expect(r.followUps[0].amountCents).toBe(50_000);
      expect(r.followUps[0].dueAt.toISOString()).toBe(
        "2026-11-22T00:00:00.000Z",
      );
      expect(r.followUps[0].description).toBe("Projeto Alfa — Parcela 2/2");
      expect(total(r)).toBe(100_000);
    });

    it("3x com resto: 33,34 + 33,33 + 33,33, soma = setup e cadência de 2 meses", () => {
      const r = resolveInitialCharge(
        parcelado([oneTime(100)], 3, 2),
        "boleto",
        CTX,
      );
      expect(r.kind === "INITIAL_CHARGE" && r.amountCents).toBe(3334);
      expect(
        r.kind === "INITIAL_CHARGE" && r.followUps.map((f) => f.amountCents),
      ).toEqual([3333, 3333]);
      expect(
        r.kind === "INITIAL_CHARGE" &&
          r.followUps.map((f) => f.dueAt.toISOString().slice(0, 10)),
      ).toEqual(["2026-12-22", "2027-02-22"]);
      expect(total(r)).toBe(10_000);
    });

    it("setup + mensalidade: parcela só o setup; a mensalidade continua fora", () => {
      const items = [recurring(500, 900)];
      const r = resolveInitialCharge(parcelado(items, 3), null, CTX);
      expect(r.kind === "INITIAL_CHARGE" && r.moment).toBe("SIGNATURE");
      expect(total(r)).toBe(90_000);
      expect(r.kind === "INITIAL_CHARGE" && r.description).toBe(
        "Projeto Alfa — Implantação — Parcela 1/3",
      );
      expect(resolveRecurringAmountCents(parcelado(items, 3), null)).toBe(
        50_000,
      );
    });

    it("Pix: o desconto incide no total e a soma das parcelas é o setup com desconto", () => {
      const r = resolveInitialCharge(parcelado([oneTime(1000)], 3), "pix", CTX);
      expect(total(r)).toBe(90_000);
    });

    it("entrada + setup parcelado: entrada agora; saldo em N parcelas; total preservado", () => {
      const t = terms({
        downPayment: {
          mode: "PERCENTAGE",
          percentBps: 5000,
          balanceDueDays: 30,
        },
      });
      const r = resolveInitialCharge(
        parcelado([oneTime(1000)], 2, 1, t),
        null,
        CTX,
      );
      expect(r.kind).toBe("INITIAL_CHARGE");
      if (r.kind !== "INITIAL_CHARGE") return;
      expect(r.amountCents).toBe(50_000);
      expect(r.components[0].kind).toBe("DOWN_PAYMENT");
      expect(r.followUps.map((f) => f.amountCents)).toEqual([25_000, 25_000]);
      expect(
        r.followUps.map((f) => f.dueAt.toISOString().slice(0, 10)),
      ).toEqual(["2026-11-21", "2026-12-21"]);
      expect(r.followUps[0].description).toBe(
        "Projeto Alfa — Saldo — Parcela 1/2",
      );
      expect(total(r)).toBe(100_000);
    });

    it("entrada + Pix + parcelas: soma exata do setup com desconto", () => {
      const t = terms(
        {
          downPayment: {
            mode: "FIXED",
            fixedCents: 33_333,
            balanceDueDays: 10,
          },
        },
        1000,
      );
      const r = resolveInitialCharge(
        parcelado([oneTime(1000)], 3, 1, t),
        "pix",
        CTX,
      );
      expect(total(r)).toBe(90_000);
    });
  });

  it("addMonthsToDateKey limita o dia ao fim do mês alvo", () => {
    expect(addMonthsToDateKey("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsToDateKey("2026-11-30", 3)).toBe("2027-02-28");
    expect(addMonthsToDateKey("2026-10-22", 0)).toBe("2026-10-22");
  });

  it("vencimento usa o dia do fuso da operação (22h em SP já é 'hoje', não amanhã UTC)", () => {
    const lateNight = new Date("2026-10-23T01:30:00.000Z"); // 22:30 de 22/10 em SP
    const r = resolveInitialCharge(snap([oneTime(100)]), null, {
      ...CTX,
      now: lateNight,
    });
    expect(r.kind === "INITIAL_CHARGE" && r.dueAt.toISOString()).toBe(
      "2026-10-25T00:00:00.000Z",
    );
  });
});
