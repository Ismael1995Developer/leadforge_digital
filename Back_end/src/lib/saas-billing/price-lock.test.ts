import { describe, expect, it } from "vitest";
import {
  decidePriceLock,
  priceLockWindow,
  type PriceLockInput,
} from "./price-lock";

// Liberação da versão nova: 16/12/2026 às 10h (Brasília).
const startedAt = new Date("2026-12-16T13:00:00.000Z");
const window = priceLockWindow(startedAt);
const at = (iso: string) => new Date(`${iso}T03:00:00.000Z`); // meia-noite BRT

function input(over: Partial<PriceLockInput> = {}): PriceLockInput {
  return {
    now: at("2027-06-01"),
    window,
    targetVersionId: "v2",
    subscription: {
      status: "active",
      billingCycle: "monthly",
      currentPeriodEnd: at("2027-07-01"),
      offerVersionId: "v1",
    },
    liveTransition: null,
    noticeSent: false,
    renewalDue: false,
    ...over,
  };
}

describe("janela do preço travado", () => {
  it("1 ano a partir da liberação, aviso 30 dias antes e 3 meses de carência", () => {
    expect(window.lockedUntil).toEqual(at("2027-12-16"));
    expect(window.noticeFrom).toEqual(at("2027-11-16"));
    expect(window.graceEndsAt).toEqual(at("2028-03-16"));
  });
});

describe("decidePriceLock", () => {
  it("dentro do ano travado não faz nada", () => {
    expect(decidePriceLock(input())).toEqual([]);
  });

  it("quem já está na versão nova não entra na regra", () => {
    expect(
      decidePriceLock(
        input({
          now: at("2028-05-01"),
          subscription: {
            ...input().subscription,
            offerVersionId: "v2",
            currentPeriodEnd: at("2028-05-16"),
          },
          renewalDue: true,
        }),
      ),
    ).toEqual([]);
  });

  it("30 dias antes do fim manda o aviso uma vez", () => {
    const base = input({
      now: at("2027-11-16"),
      subscription: {
        ...input().subscription,
        currentPeriodEnd: at("2027-12-10"),
      },
    });
    expect(decidePriceLock(base)).toEqual([{ kind: "notice" }]);
    expect(decidePriceLock({ ...base, noticeSent: true })).toEqual([]);
  });

  it("a renovação que cai no fim do ano travado ganha a proposta", () => {
    expect(
      decidePriceLock(
        input({
          now: at("2027-11-20"),
          noticeSent: true,
          subscription: {
            ...input().subscription,
            currentPeriodEnd: at("2027-12-20"),
          },
        }),
      ),
    ).toEqual([{ kind: "propose", grace: false, renewalsLeft: 3 }]);
  });

  it("mensal sem aceite: renova no preço antigo e recebe nova proposta a cada mês", () => {
    const actions = decidePriceLock(
      input({
        now: at("2028-01-25"),
        noticeSent: true,
        subscription: {
          ...input().subscription,
          currentPeriodEnd: at("2028-02-20"),
        },
      }),
    );
    expect(actions).toEqual([
      { kind: "propose", grace: true, renewalsLeft: 1 },
    ]);
    // Renovação dentro da carência: nada de corte, a cobrança sai no preço antigo.
    expect(
      decidePriceLock(
        input({
          now: at("2028-02-15"),
          noticeSent: true,
          liveTransition: { status: "proposed", toVersionId: "v2" },
          subscription: {
            ...input().subscription,
            currentPeriodEnd: at("2028-02-20"),
          },
          renewalDue: true,
        }),
      ),
    ).toEqual([]);
  });

  it("mensal: na renovação depois dos 3 meses sem aceite, corta", () => {
    expect(
      decidePriceLock(
        input({
          now: at("2028-03-15"),
          noticeSent: true,
          liveTransition: { status: "proposed", toVersionId: "v2" },
          subscription: {
            ...input().subscription,
            currentPeriodEnd: at("2028-03-20"),
          },
          renewalDue: true,
        }),
      ),
    ).toEqual([{ kind: "cut", remainderUntil: null }]);
  });

  it("aceitou (transição agendada): nunca corta", () => {
    expect(
      decidePriceLock(
        input({
          now: at("2028-03-15"),
          noticeSent: true,
          liveTransition: { status: "scheduled", toVersionId: "v2" },
          subscription: {
            ...input().subscription,
            currentPeriodEnd: at("2028-03-20"),
          },
          renewalDue: true,
        }),
      ),
    ).toEqual([]);
  });

  it("anual: propõe e, sem aceite, termina no fim do ano pago", () => {
    const yearly = {
      ...input().subscription,
      billingCycle: "yearly" as const,
      currentPeriodEnd: at("2028-06-01"),
    };
    expect(
      decidePriceLock(
        input({
          now: at("2028-01-10"),
          noticeSent: true,
          subscription: yearly,
        }),
      ),
    ).toEqual([{ kind: "propose", grace: true, renewalsLeft: 0 }]);
    expect(
      decidePriceLock(
        input({
          now: at("2028-05-20"),
          noticeSent: true,
          subscription: yearly,
          liveTransition: { status: "proposed", toVersionId: "v2" },
          renewalDue: true,
        }),
      ),
    ).toEqual([{ kind: "cut", remainderUntil: null }]);
  });

  it("anual que vence dentro dos 3 meses usa o restante sem nova cobrança", () => {
    expect(
      decidePriceLock(
        input({
          now: at("2028-01-05"),
          noticeSent: true,
          renewalDue: true,
          subscription: {
            ...input().subscription,
            billingCycle: "yearly",
            currentPeriodEnd: at("2028-01-10"),
          },
        }),
      ),
    ).toEqual([{ kind: "cut", remainderUntil: at("2028-03-16") }]);
  });

  it("atraso ou cancelamento seguem a régua de sempre", () => {
    for (const status of ["past_due", "cancel_at_period_end", "read_only"]) {
      expect(
        decidePriceLock(
          input({
            now: at("2028-03-15"),
            renewalDue: true,
            subscription: {
              ...input().subscription,
              status,
              currentPeriodEnd: at("2028-03-20"),
            },
          }),
        ),
      ).toEqual([]);
    }
  });
});
