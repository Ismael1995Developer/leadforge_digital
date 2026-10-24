import { describe, expect, it } from "vitest";
import {
  addDaysToDateKey,
  calendarDaysPastDue,
  computeCustomerLifecycleState,
  isLifecycleManagedSlug,
  lifecycleStateFromStageSlug,
  type CustomerLifecycleInput,
  type LifecycleInvoiceFact,
} from "./status";
import { LIFECYCLE_POLICY, LIFECYCLE_STAGE_SLUG } from "./types";

const TZ = "America/Sao_Paulo";
/** Meio-dia em São Paulo do dia dado (15h UTC). */
const noon = (day: string) => new Date(`${day}T15:00:00Z`);
/** Vencimento como o Financeiro grava: meia-noite UTC do dia. */
const due = (day: string) => new Date(`${day}T00:00:00Z`);

function pending(day: string): LifecycleInvoiceFact {
  return { status: "PENDING", dueDate: due(day), paidAt: null };
}
function paid(day: string, paidAt = noon(day)): LifecycleInvoiceFact {
  return { status: "PAID", dueDate: due(day), paidAt };
}

function state(overrides: Partial<CustomerLifecycleInput>) {
  return computeCustomerLifecycleState({
    now: noon("2026-10-20"),
    timeZone: TZ,
    trialEndsAt: null,
    clientCancelled: false,
    contractsCancelled: false,
    dealLostAt: null,
    invoices: [],
    ...overrides,
  });
}

describe("política de prazos", () => {
  it("teste de 7 dias, 1ª cobrança em 3 dias, D+1/D+4/D+6 e cliente novo D+1/D+3", () => {
    expect(LIFECYCLE_POLICY.defaultTrialDays).toBe(7);
    expect(LIFECYCLE_POLICY.firstChargeDueDays).toBe(3);
    expect(LIFECYCLE_POLICY.activeCustomer).toEqual({
      graceFromDay: 1,
      readOnlyFromDay: 4,
      suspendedFromDay: 6,
    });
    expect(LIFECYCLE_POLICY.newCustomer).toEqual({
      readOnlyFromDay: 1,
      suspendedFromDay: 3,
    });
  });
});

describe("calendarDaysPastDue — dia do vencimento no fuso da operação", () => {
  it("0 no próprio dia, 1 no seguinte, negativo antes", () => {
    expect(calendarDaysPastDue(due("2026-10-13"), noon("2026-10-13"), TZ)).toBe(
      0,
    );
    expect(calendarDaysPastDue(due("2026-10-13"), noon("2026-10-14"), TZ)).toBe(
      1,
    );
    expect(calendarDaysPastDue(due("2026-10-13"), noon("2026-10-11"), TZ)).toBe(
      -2,
    );
  });

  it("22h do dia do vencimento em São Paulo (já dia seguinte em UTC) ainda é o dia do vencimento", () => {
    const lateEvening = new Date("2026-10-14T01:00:00Z"); // 13/10 22:00 em SP
    expect(calendarDaysPastDue(due("2026-10-13"), lateEvening, TZ)).toBe(0);
  });

  it("soma dias em data de calendário atravessando o mês", () => {
    expect(addDaysToDateKey("2026-10-30", 3)).toBe("2026-11-02");
  });
});

describe("cliente novo (teste → aguardando → somente leitura → suspenso)", () => {
  const trialEndsAt = new Date("2026-10-10T17:00:00Z");

  it("durante o teste: TRIAL", () => {
    expect(state({ now: noon("2026-10-05"), trialEndsAt })).toBe("TRIAL");
  });

  it("borda: 1 ms antes do fim ainda é teste; no instante do fim já não é", () => {
    expect(
      state({ now: new Date(trialEndsAt.getTime() - 1), trialEndsAt }),
    ).toBe("TRIAL");
    expect(state({ now: trialEndsAt, trialEndsAt })).toBe("AWAITING_PAYMENT");
  });

  it("fim do teste sem cobrança emitida: aguardando — nunca escala sem fatura", () => {
    expect(state({ now: noon("2026-11-30"), trialEndsAt })).toBe(
      "AWAITING_PAYMENT",
    );
  });

  it("prazo de 3 dias: aguardando até o vencimento, inclusive", () => {
    const invoices = [pending("2026-10-13")];
    expect(state({ now: noon("2026-10-11"), trialEndsAt, invoices })).toBe(
      "AWAITING_PAYMENT",
    );
    expect(state({ now: noon("2026-10-13"), trialEndsAt, invoices })).toBe(
      "AWAITING_PAYMENT",
    );
  });

  it("D+1 e D+2: somente leitura (sem carência para quem nunca pagou)", () => {
    const invoices = [pending("2026-10-13")];
    expect(state({ now: noon("2026-10-14"), trialEndsAt, invoices })).toBe(
      "READ_ONLY",
    );
    expect(state({ now: noon("2026-10-15"), trialEndsAt, invoices })).toBe(
      "READ_ONLY",
    );
  });

  it("D+3: suspenso", () => {
    const invoices = [pending("2026-10-13")];
    expect(state({ now: noon("2026-10-16"), trialEndsAt, invoices })).toBe(
      "SUSPENDED",
    );
  });

  it("pagamento em qualquer ponto: ativo (inclusive durante o teste)", () => {
    expect(
      state({
        now: noon("2026-10-16"),
        trialEndsAt,
        invoices: [paid("2026-10-13", noon("2026-10-16"))],
      }),
    ).toBe("ACTIVE");
    expect(
      state({
        now: noon("2026-10-05"),
        trialEndsAt,
        invoices: [paid("2026-10-13", noon("2026-10-05"))],
      }),
    ).toBe("ACTIVE");
  });

  it("fatura cancelada não conta: nem atraso, nem pagamento", () => {
    expect(
      state({
        now: noon("2026-10-30"),
        trialEndsAt,
        invoices: [
          { status: "CANCELLED", dueDate: due("2026-10-13"), paidAt: null },
        ],
      }),
    ).toBe("AWAITING_PAYMENT");
  });

  it("sem teste e sem fatura: fora do ciclo", () => {
    expect(state({})).toBeNull();
  });
});

describe("cliente que já pagou (mensalidade recorrente)", () => {
  const history = [paid("2026-09-01")];

  it.each([
    ["2026-10-01", "ACTIVE"],
    ["2026-10-02", "GRACE_PERIOD"],
    ["2026-10-04", "GRACE_PERIOD"],
    ["2026-10-05", "READ_ONLY"],
    ["2026-10-06", "READ_ONLY"],
    ["2026-10-07", "SUSPENDED"],
    ["2026-11-20", "SUSPENDED"],
  ] as const)("fatura vencida em 01/10, hoje %s → %s", (today, expected) => {
    expect(
      state({
        now: noon(today),
        invoices: [...history, pending("2026-10-01")],
      }),
    ).toBe(expected);
  });

  it("fatura ainda a vencer: ativo", () => {
    expect(
      state({
        now: noon("2026-10-20"),
        invoices: [...history, pending("2026-11-01")],
      }),
    ).toBe("ACTIVE");
  });

  it("a fatura mais atrasada decide", () => {
    expect(
      state({
        now: noon("2026-10-20"),
        invoices: [...history, pending("2026-10-19"), pending("2026-10-10")],
      }),
    ).toBe("SUSPENDED");
  });

  it("regularização: pagar a vencida volta a ativo na hora", () => {
    expect(
      state({
        now: noon("2026-10-20"),
        invoices: [...history, paid("2026-10-01", noon("2026-10-20"))],
      }),
    ).toBe("ACTIVE");
  });
});

describe("cancelamento", () => {
  it("cliente cancelado: cancelado, mesmo com pagamento", () => {
    expect(
      state({ clientCancelled: true, invoices: [paid("2026-10-01")] }),
    ).toBe("CANCELLED");
  });

  it("todos os contratos cancelados: cancelado", () => {
    expect(
      state({ contractsCancelled: true, invoices: [paid("2026-10-01")] }),
    ).toBe("CANCELLED");
  });

  it("negócio perdido: cancelado — a não ser que pague depois da perda", () => {
    const lostAt = noon("2026-10-15");
    expect(state({ dealLostAt: lostAt, invoices: [paid("2026-10-01")] })).toBe(
      "CANCELLED",
    );
    expect(
      state({
        dealLostAt: lostAt,
        invoices: [paid("2026-10-01", noon("2026-10-18"))],
      }),
    ).toBe("ACTIVE");
  });
});

describe("etapas do pipeline", () => {
  it("cada estado tem a sua etapa e a etapa devolve o estado", () => {
    for (const [stateKey, slug] of Object.entries(LIFECYCLE_STAGE_SLUG)) {
      expect(lifecycleStateFromStageSlug(slug)).toBe(stateKey);
      expect(isLifecycleManagedSlug(slug)).toBe(true);
    }
  });

  it("checkout e etapas de outros pipelines não são do ciclo", () => {
    expect(lifecycleStateFromStageSlug("checkout_iniciado")).toBeNull();
    expect(isLifecycleManagedSlug("checkout_iniciado")).toBe(false);
    expect(isLifecycleManagedSlug("negociacao")).toBe(false);
    expect(isLifecycleManagedSlug(null)).toBe(false);
  });
});

describe("política definitiva — cliente novo nunca passa por carência", () => {
  it("do vencimento até D+10, sem pagamento: aguardando → somente leitura → suspenso, nunca carência", () => {
    const trialEndsAt = new Date("2026-10-10T17:00:00Z");
    const seen = Array.from({ length: 11 }, (_, d) =>
      state({
        now: noon(addDaysToDateKey("2026-10-13", d)),
        trialEndsAt,
        invoices: [pending("2026-10-13")],
      }),
    );
    expect(seen).not.toContain("GRACE_PERIOD");
    expect(seen.slice(0, 4)).toEqual([
      "AWAITING_PAYMENT", // D
      "READ_ONLY", // D+1
      "READ_ONLY", // D+2
      "SUSPENDED", // D+3
    ]);
  });
});
