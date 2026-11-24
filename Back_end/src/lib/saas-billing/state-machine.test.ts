import { describe, expect, it } from "vitest";
import {
  nextDueEvent,
  renewalChargeDue,
  settleDueEvents,
  SUBSCRIPTION_STATUSES,
  transition,
  type SubscriptionEvent,
  type SubscriptionState,
  type SubscriptionStatus,
} from "./state-machine";

const P0 = new Date("2032-01-10T03:00:00Z"); // 10/01 00:00 em São Paulo
const P1 = new Date("2032-02-10T03:00:00Z"); // fim do período = dia D
const P2 = new Date("2032-03-10T03:00:00Z");
const MID = new Date("2032-01-20T15:00:00Z");

function stateOf(
  status: SubscriptionStatus,
  patch: Partial<SubscriptionState> = {},
): SubscriptionState {
  const pending = status === "pending_payment" || status === "abandoned";
  return {
    status,
    suspensionReason: status === "suspended" ? "delinquency" : null,
    packageCode: "premium",
    pendingPackageCode: null,
    currentPeriodStart: pending ? null : P0,
    currentPeriodEnd: pending ? null : P1,
    ...patch,
  };
}

const charge = (over: object = {}) => ({
  packageCode: "premium" as const,
  periodStart: P0,
  periodEnd: P1,
  ...over,
});

const EVENTS: SubscriptionEvent[] = [
  { type: "PAYMENT_CONFIRMED", charge: charge() },
  {
    type: "PAYMENT_CONFIRMED",
    charge: charge({ periodStart: P1, periodEnd: P2 }),
  },
  { type: "CHARGE_EXPIRED" },
  { type: "PERIOD_ENDED_UNPAID" },
  { type: "GRACE_ELAPSED" },
  { type: "READ_ONLY_ELAPSED" },
  { type: "SUSPENSION_ELAPSED" },
  { type: "CANCEL_REQUESTED" },
  { type: "CANCEL_REVOKED" },
  { type: "PERIOD_END_REACHED" },
  { type: "PLAN_CHANGE_SCHEDULED", to: "plus" },
  { type: "PLAN_CHANGE_SCHEDULED", to: "premium" },
  { type: "PLAN_CHANGE_CLEARED" },
  { type: "REFUND_CONFIRMED" },
  { type: "CHARGEBACK" },
  { type: "ADMIN_SUSPEND" },
  { type: "ADMIN_END" },
  { type: "ADMIN_REINSTATE" },
];

// Espelho das transições que o banco aceita (migration …state_machine).
const LEGAL: Record<SubscriptionStatus, readonly SubscriptionStatus[]> = {
  pending_payment: ["active", "abandoned"],
  active: ["past_due", "cancel_at_period_end", "suspended", "refunded"],
  past_due: ["active", "read_only", "suspended", "refunded"],
  read_only: ["active", "suspended", "refunded"],
  suspended: ["active", "ended", "refunded"],
  cancel_at_period_end: ["active", "ended", "suspended", "refunded"],
  ended: [],
  refunded: [],
  abandoned: [],
};

const NOWS = [
  new Date("2032-01-05T12:00:00Z"),
  MID,
  new Date("2032-02-10T03:00:00Z"),
  new Date("2032-02-14T03:00:00Z"),
  new Date("2032-02-16T03:00:00Z"),
  new Date("2032-06-01T03:00:00Z"),
];

describe("invariantes da máquina de estados", () => {
  const cases = SUBSCRIPTION_STATUSES.flatMap((status) =>
    EVENTS.flatMap((event) => NOWS.map((now) => ({ status, event, now }))),
  );

  it("toda transição aplicada é uma das legais do banco", () => {
    for (const { status, event, now } of cases) {
      const result = transition(stateOf(status), event, now);
      if (result.outcome === "applied" && result.next.status !== status) {
        expect(LEGAL[status]).toContain(result.next.status);
      }
    }
  });

  it("estado terminal nunca reabre nem muda", () => {
    for (const status of ["ended", "refunded", "abandoned"] as const) {
      for (const { event, now } of cases.filter((c) => c.status === status)) {
        expect(transition(stateOf(status), event, now)).toEqual({
          outcome: "rejected",
          reason: "terminal",
        });
      }
    }
  });

  it("só o pagamento confirmado ativa uma assinatura pendente (nenhum pendente libera Plus/Premium)", () => {
    for (const { event, now } of cases.filter(
      (c) => c.status === "pending_payment",
    )) {
      const result = transition(stateOf("pending_payment"), event, now);
      if (result.outcome === "applied" && result.next.status === "active") {
        expect(event.type).toBe("PAYMENT_CONFIRMED");
      }
    }
  });

  it("D25: só a ativação paga devolve o efeito de encerrar a promoção", () => {
    for (const { status, event, now } of cases) {
      const result = transition(stateOf(status), event, now);
      if (
        result.outcome === "applied" &&
        result.effects.includes("promotion_forfeited")
      ) {
        expect(status).toBe("pending_payment");
        expect(event.type).toBe("PAYMENT_CONFIRMED");
        expect(result.next.status).toBe("active");
      }
    }
  });

  it("mudança de plano só é agendada em assinatura ativa, nunca no período vigente (D21)", () => {
    for (const status of SUBSCRIPTION_STATUSES) {
      const result = transition(
        stateOf(status, { packageCode: "plus" }),
        { type: "PLAN_CHANGE_SCHEDULED", to: "premium" },
        MID,
      );
      if (status === "active") {
        expect(result).toMatchObject({
          outcome: "applied",
          next: { packageCode: "plus", pendingPackageCode: "premium" },
          effects: [],
        });
      } else {
        expect(result.outcome).toBe("rejected");
      }
    }
  });
});

describe("transições principais", () => {
  it("pendente + pagamento confirmado → ativa com o período da cobrança paga", () => {
    const result = transition(
      stateOf("pending_payment", { packageCode: "plus" }),
      { type: "PAYMENT_CONFIRMED", charge: charge({ packageCode: "plus" }) },
      MID,
    );
    expect(result).toMatchObject({
      outcome: "applied",
      next: {
        status: "active",
        packageCode: "plus",
        currentPeriodStart: P0,
        currentPeriodEnd: P1,
      },
      effects: ["package_activated", "promotion_forfeited"],
    });
  });

  it("pagamento de período já encerrado não ativa", () => {
    expect(
      transition(
        stateOf("pending_payment"),
        { type: "PAYMENT_CONFIRMED", charge: charge() },
        new Date("2032-03-01T00:00:00Z"),
      ),
    ).toEqual({ outcome: "rejected", reason: "period_already_elapsed" });
  });

  it("pendente expirada → abandonada; desistir também", () => {
    expect(
      transition(stateOf("pending_payment"), { type: "CHARGE_EXPIRED" }, MID),
    ).toMatchObject({ outcome: "applied", next: { status: "abandoned" } });
    expect(
      transition(stateOf("pending_payment"), { type: "CANCEL_REQUESTED" }, MID),
    ).toMatchObject({ outcome: "applied", next: { status: "abandoned" } });
  });

  it("renovação paga estende o período a partir do fim anterior, sem duplicar", () => {
    const renewal = {
      type: "PAYMENT_CONFIRMED",
      charge: charge({ periodStart: P1, periodEnd: P2 }),
    } as const;
    const first = transition(stateOf("active"), renewal, MID);
    expect(first).toMatchObject({
      outcome: "applied",
      next: { status: "active", currentPeriodStart: P1, currentPeriodEnd: P2 },
      effects: ["package_renewed"],
    });
    // repetir a mesma cobrança sobre o resultado não aplica de novo
    if (first.outcome !== "applied") throw new Error("esperado applied");
    expect(transition(first.next, renewal, MID)).toEqual({
      outcome: "rejected",
      reason: "charge_already_applied",
    });
  });

  it("cobrança que pula um período é recusada", () => {
    expect(
      transition(
        stateOf("active"),
        {
          type: "PAYMENT_CONFIRMED",
          charge: charge({
            periodStart: P2,
            periodEnd: new Date("2032-04-10T03:00:00Z"),
          }),
        },
        MID,
      ),
    ).toEqual({ outcome: "rejected", reason: "charge_not_next_period" });
  });

  it("pagamento em atraso, leitura ou suspensão reativa", () => {
    for (const status of ["past_due", "read_only", "suspended"] as const) {
      expect(
        transition(
          stateOf(status),
          {
            type: "PAYMENT_CONFIRMED",
            charge: charge({ periodStart: P1, periodEnd: P2 }),
          },
          new Date("2032-02-16T12:00:00Z"),
        ),
      ).toMatchObject({ outcome: "applied", next: { status: "active" } });
    }
  });

  it("pagamento com cancelamento pendente é recusado (vira estorno, não reativação)", () => {
    expect(
      transition(
        stateOf("cancel_at_period_end"),
        {
          type: "PAYMENT_CONFIRMED",
          charge: charge({ periodStart: P1, periodEnd: P2 }),
        },
        MID,
      ),
    ).toEqual({ outcome: "rejected", reason: "cancellation_pending" });
  });

  it("cancelar: usa até o fim, pode desistir antes e encerra no fim", () => {
    const cancelled = transition(
      stateOf("active"),
      { type: "CANCEL_REQUESTED" },
      MID,
    );
    expect(cancelled).toMatchObject({
      outcome: "applied",
      next: { status: "cancel_at_period_end" },
    });
    expect(
      transition(
        stateOf("cancel_at_period_end"),
        { type: "CANCEL_REVOKED" },
        MID,
      ),
    ).toMatchObject({ outcome: "applied", next: { status: "active" } });
    expect(
      transition(
        stateOf("cancel_at_period_end"),
        { type: "PERIOD_END_REACHED" },
        MID,
      ),
    ).toEqual({ outcome: "rejected", reason: "not_due_yet" });
    expect(
      transition(
        stateOf("cancel_at_period_end"),
        { type: "PERIOD_END_REACHED" },
        P1,
      ),
    ).toMatchObject({
      outcome: "applied",
      next: { status: "ended" },
      effects: ["package_ended"],
    });
    expect(
      transition(
        stateOf("cancel_at_period_end"),
        { type: "CANCEL_REVOKED" },
        P1,
      ),
    ).toEqual({ outcome: "rejected", reason: "period_already_elapsed" });
  });

  it("downgrade e upgrade são agendados e a renovação paga os aplica", () => {
    const scheduled = transition(
      stateOf("active"),
      { type: "PLAN_CHANGE_SCHEDULED", to: "plus" },
      MID,
    );
    if (scheduled.outcome !== "applied") throw new Error("esperado applied");
    expect(scheduled.next).toMatchObject({
      status: "active",
      packageCode: "premium",
      pendingPackageCode: "plus",
    });
    expect(
      transition(
        scheduled.next,
        { type: "PLAN_CHANGE_SCHEDULED", to: "plus" },
        MID,
      ),
    ).toEqual({ outcome: "rejected", reason: "already_scheduled" });
    expect(
      transition(
        stateOf("active", { packageCode: "plus" }),
        { type: "PLAN_CHANGE_SCHEDULED", to: "plus" },
        MID,
      ),
    ).toEqual({ outcome: "rejected", reason: "not_a_change" });

    const renewed = transition(
      scheduled.next,
      {
        type: "PAYMENT_CONFIRMED",
        charge: charge({ packageCode: "plus", periodStart: P1, periodEnd: P2 }),
      },
      MID,
    );
    expect(renewed).toMatchObject({
      outcome: "applied",
      next: { packageCode: "plus", pendingPackageCode: null },
      effects: ["package_renewed", "package_changed"],
    });
    // sem agendamento, cobrança de outro pacote não troca o pacote
    expect(
      transition(
        stateOf("active"),
        {
          type: "PAYMENT_CONFIRMED",
          charge: charge({
            packageCode: "plus",
            periodStart: P1,
            periodEnd: P2,
          }),
        },
        MID,
      ),
    ).toEqual({ outcome: "rejected", reason: "charge_package_mismatch" });
    expect(
      transition(scheduled.next, { type: "PLAN_CHANGE_CLEARED" }, MID),
    ).toMatchObject({ outcome: "applied", next: { pendingPackageCode: null } });
    expect(
      transition(stateOf("active"), { type: "PLAN_CHANGE_CLEARED" }, MID),
    ).toEqual({ outcome: "rejected", reason: "nothing_scheduled" });

    // upgrade: o direito do destino só chega com a cobrança do destino paga
    const upgrade = transition(
      stateOf("active", { packageCode: "plus" }),
      { type: "PLAN_CHANGE_SCHEDULED", to: "premium" },
      MID,
    );
    if (upgrade.outcome !== "applied") throw new Error("esperado applied");
    expect(upgrade.next.packageCode).toBe("plus");
    expect(
      transition(
        upgrade.next,
        {
          type: "PAYMENT_CONFIRMED",
          charge: charge({
            packageCode: "premium",
            periodStart: P1,
            periodEnd: P2,
          }),
        },
        MID,
      ),
    ).toMatchObject({
      outcome: "applied",
      next: { packageCode: "premium", pendingPackageCode: null },
      effects: ["package_renewed", "package_changed"],
    });
    // um agendamento diferente substitui o anterior
    expect(
      transition(
        scheduled.next,
        { type: "PLAN_CHANGE_SCHEDULED", to: "premium" },
        MID,
      ),
    ).toEqual({ outcome: "rejected", reason: "not_a_change" });
  });

  it("estorno é evento definido: pago → refunded; sem pagamento, recusado", () => {
    for (const status of [
      "active",
      "past_due",
      "read_only",
      "suspended",
      "cancel_at_period_end",
    ] as const) {
      expect(
        transition(stateOf(status), { type: "REFUND_CONFIRMED" }, MID),
      ).toMatchObject({
        outcome: "applied",
        next: { status: "refunded" },
        effects: ["package_ended"],
      });
    }
    expect(
      transition(stateOf("pending_payment"), { type: "REFUND_CONFIRMED" }, MID),
    ).toEqual({ outcome: "rejected", reason: "nothing_paid" });
  });

  it("chargeback e suspensão administrativa suspendem, sem apagar nada", () => {
    expect(
      transition(stateOf("active"), { type: "CHARGEBACK" }, MID),
    ).toMatchObject({ outcome: "applied", next: { status: "suspended" } });
    // chargeback sobre uma suspensão por inadimplência prevalece (015.3)
    expect(
      transition(stateOf("suspended"), { type: "CHARGEBACK" }, MID),
    ).toMatchObject({
      outcome: "applied",
      next: { suspensionReason: "chargeback" },
    });
    expect(
      transition(stateOf("active"), { type: "ADMIN_SUSPEND" }, MID),
    ).toMatchObject({ outcome: "applied", next: { status: "suspended" } });
  });
});

describe("régua de inadimplência (D+1 a D+6, calendário de São Paulo)", () => {
  // P1 = 10/02 00:00 SP é o dia D. D+4 = 14/02 00:00 SP; D+6 = 16/02 00:00 SP.
  const at = (iso: string) => new Date(iso);

  it("até o instante do fim do período não há atraso", () => {
    expect(
      nextDueEvent(stateOf("active"), at("2032-02-10T02:59:59.999Z")),
    ).toBeNull();
    expect(nextDueEvent(stateOf("active"), P1)).toEqual({
      type: "PERIOD_ENDED_UNPAID",
    });
  });

  it("D+3 às 23:59 em São Paulo ainda opera; D+4 às 00:00 vira leitura", () => {
    const pastDue = stateOf("past_due");
    expect(nextDueEvent(pastDue, at("2032-02-14T02:59:59.999Z"))).toBeNull();
    expect(nextDueEvent(pastDue, at("2032-02-14T03:00:00.000Z"))).toEqual({
      type: "GRACE_ELAPSED",
    });
  });

  it("D+5 às 23:59 ainda é leitura; D+6 às 00:00 suspende", () => {
    const readOnly = stateOf("read_only");
    expect(nextDueEvent(readOnly, at("2032-02-16T02:59:59.999Z"))).toBeNull();
    expect(nextDueEvent(readOnly, at("2032-02-16T03:00:00.000Z"))).toEqual({
      type: "READ_ONLY_ELAPSED",
    });
  });

  it("suspensão encerra depois do prazo e volta ao Free", () => {
    const suspended = stateOf("suspended");
    expect(nextDueEvent(suspended, at("2032-03-17T02:59:59.999Z"))).toBeNull();
    expect(nextDueEvent(suspended, at("2032-03-17T03:00:00.000Z"))).toEqual({
      type: "SUSPENSION_ELAPSED",
    });
  });

  it("um job atrasado alcança a régua inteira, em ordem, sem pular etapa", () => {
    const { events, final } = settleDueEvents(
      stateOf("active"),
      at("2032-06-01T12:00:00Z"),
    );
    expect(events.map((e) => e.type)).toEqual([
      "PERIOD_ENDED_UNPAID",
      "GRACE_ELAPSED",
      "READ_ONLY_ELAPSED",
      "SUSPENSION_ELAPSED",
    ]);
    expect(final.status).toBe("ended");
    expect(settleDueEvents(final, at("2032-06-01T12:00:00Z")).events).toEqual(
      [],
    );
  });

  it("assinatura pendente ou terminal não tem evento de tempo", () => {
    expect(
      nextDueEvent(stateOf("pending_payment"), at("2033-01-01T00:00:00Z")),
    ).toBeNull();
    expect(
      nextDueEvent(stateOf("ended"), at("2033-01-01T00:00:00Z")),
    ).toBeNull();
  });
});

describe("cobrança de renovação", () => {
  it("só nasce dentro da janela de 7 dias, uma vez, e só para quem ainda pode pagar", () => {
    // janela abre em D-7 = 03/02 00:00 SP
    expect(
      renewalChargeDue(
        stateOf("active"),
        new Date("2032-02-03T02:59:00Z"),
        false,
      ),
    ).toBe(false);
    expect(
      renewalChargeDue(
        stateOf("active"),
        new Date("2032-02-03T03:00:00Z"),
        false,
      ),
    ).toBe(true);
    expect(
      renewalChargeDue(
        stateOf("active"),
        new Date("2032-02-05T03:00:00Z"),
        true,
      ),
    ).toBe(false);
    for (const status of [
      "pending_payment",
      "cancel_at_period_end",
      "ended",
      "refunded",
      "abandoned",
    ] as const) {
      expect(
        renewalChargeDue(
          stateOf(status),
          new Date("2032-02-09T03:00:00Z"),
          false,
        ),
      ).toBe(false);
    }
    expect(
      renewalChargeDue(
        stateOf("past_due"),
        new Date("2032-02-12T03:00:00Z"),
        false,
      ),
    ).toBe(true);
  });
});

describe("suspensão: inadimplência, chargeback e administrativa (015.3)", () => {
  const suspended = (reason: "delinquency" | "chargeback" | "admin") =>
    stateOf("suspended", { suspensionReason: reason });
  const LATE = new Date("2033-01-01T12:00:00Z");
  const renewal = {
    type: "PAYMENT_CONFIRMED",
    charge: charge({ periodStart: P1, periodEnd: P2 }),
  } as const;

  it("cada caminho grava o seu motivo", () => {
    expect(
      transition(
        stateOf("read_only"),
        { type: "READ_ONLY_ELAPSED" },
        new Date("2032-02-16T03:00:00Z"),
      ),
    ).toMatchObject({
      next: { status: "suspended", suspensionReason: "delinquency" },
    });
    expect(
      transition(stateOf("active"), { type: "CHARGEBACK" }, MID),
    ).toMatchObject({
      next: { status: "suspended", suspensionReason: "chargeback" },
    });
    expect(
      transition(stateOf("active"), { type: "ADMIN_SUSPEND" }, MID),
    ).toMatchObject({
      next: { status: "suspended", suspensionReason: "admin" },
    });
  });

  it("só a suspensão por inadimplência encerra sozinha em D+36", () => {
    expect(
      transition(
        suspended("delinquency"),
        { type: "SUSPENSION_ELAPSED" },
        LATE,
      ),
    ).toMatchObject({
      outcome: "applied",
      next: { status: "ended", suspensionReason: null },
    });
    for (const reason of ["chargeback", "admin"] as const) {
      expect(
        transition(suspended(reason), { type: "SUSPENSION_ELAPSED" }, LATE),
      ).toEqual({ outcome: "rejected", reason: "manual_review_required" });
      // nem o relógio nem o job a encerram
      expect(nextDueEvent(suspended(reason), LATE)).toBeNull();
      expect(settleDueEvents(suspended(reason), LATE).events).toEqual([]);
    }
  });

  it("pagamento reativa só a inadimplência; chargeback e administrativa exigem revisão", () => {
    expect(transition(suspended("delinquency"), renewal, MID)).toMatchObject({
      outcome: "applied",
      next: { status: "active", suspensionReason: null },
    });
    for (const reason of ["chargeback", "admin"] as const) {
      expect(transition(suspended(reason), renewal, MID)).toEqual({
        outcome: "rejected",
        reason: "suspension_requires_review",
      });
    }
  });

  it("prioridade chargeback > administrativa > inadimplência", () => {
    expect(
      transition(suspended("delinquency"), { type: "CHARGEBACK" }, MID),
    ).toMatchObject({
      outcome: "applied",
      next: { suspensionReason: "chargeback" },
    });
    expect(
      transition(suspended("delinquency"), { type: "ADMIN_SUSPEND" }, MID),
    ).toMatchObject({
      outcome: "applied",
      next: { suspensionReason: "admin" },
    });
    expect(
      transition(suspended("chargeback"), { type: "ADMIN_SUSPEND" }, MID),
    ).toEqual({ outcome: "rejected", reason: "already_suspended" });
    expect(
      transition(suspended("chargeback"), { type: "CHARGEBACK" }, MID),
    ).toEqual({ outcome: "rejected", reason: "already_suspended" });
  });

  it("só decisão humana levanta chargeback ou suspensão administrativa", () => {
    for (const reason of ["chargeback", "admin"] as const) {
      expect(
        transition(suspended(reason), { type: "ADMIN_REINSTATE" }, MID),
      ).toMatchObject({
        outcome: "applied",
        next: { status: "active", suspensionReason: null },
      });
    }
    // a inadimplência não é levantada por decisão: só pagando
    expect(
      transition(suspended("delinquency"), { type: "ADMIN_REINSTATE" }, MID),
    ).toEqual({ outcome: "rejected", reason: "invalid_transition" });
    expect(
      transition(stateOf("active"), { type: "ADMIN_REINSTATE" }, MID).outcome,
    ).toBe("rejected");
  });

  it("estorno continua possível em qualquer suspensão", () => {
    for (const reason of ["delinquency", "chargeback", "admin"] as const) {
      expect(
        transition(suspended(reason), { type: "REFUND_CONFIRMED" }, MID),
      ).toMatchObject({ next: { status: "refunded", suspensionReason: null } });
    }
  });
});

describe("cancelamento pelo titular e encerramento por isenção (048.4 e 048.7)", () => {
  const suspended = (reason: "delinquency" | "chargeback" | "admin") =>
    stateOf("suspended", { suspensionReason: reason });
  it("cancelar em atraso dá o 1º passo legal (suspensa) e inadimplente suspensa encerra", () => {
    for (const status of ["past_due", "read_only"] as const) {
      expect(
        transition(stateOf(status), { type: "CANCEL_REQUESTED" }, MID),
      ).toMatchObject({
        outcome: "applied",
        next: { status: "suspended", suspensionReason: "delinquency" },
      });
    }
    expect(
      transition(suspended("delinquency"), { type: "CANCEL_REQUESTED" }, MID),
    ).toMatchObject({ outcome: "applied", next: { status: "ended" } });
    // Chargeback e suspensão administrativa continuam com decisão humana.
    for (const reason of ["chargeback", "admin"] as const) {
      expect(
        transition(suspended(reason), { type: "CANCEL_REQUESTED" }, MID),
      ).toMatchObject({ outcome: "rejected" });
    }
  });

  it("ADMIN_END: cada estado dá o passo que o banco permite", () => {
    expect(
      transition(stateOf("active"), { type: "ADMIN_END" }, MID),
    ).toMatchObject({
      outcome: "applied",
      next: { status: "cancel_at_period_end" },
    });
    expect(
      transition(stateOf("cancel_at_period_end"), { type: "ADMIN_END" }, MID),
    ).toMatchObject({ outcome: "applied", next: { status: "ended" } });
    expect(
      transition(stateOf("past_due"), { type: "ADMIN_END" }, MID),
    ).toMatchObject({ outcome: "applied", next: { status: "suspended" } });
    expect(
      transition(suspended("delinquency"), { type: "ADMIN_END" }, MID),
    ).toMatchObject({ outcome: "applied", next: { status: "ended" } });
  });

  it("ADMIN_END não mexe em chargeback, nem em quem não pagou ainda ou já terminou", () => {
    expect(
      transition(suspended("chargeback"), { type: "ADMIN_END" }, MID),
    ).toMatchObject({ outcome: "rejected", reason: "manual_review_required" });
    for (const status of [
      "pending_payment",
      "ended",
      "refunded",
      "abandoned",
    ] as const) {
      expect(
        transition(stateOf(status), { type: "ADMIN_END" }, MID),
      ).toMatchObject({ outcome: "rejected" });
    }
  });
});
