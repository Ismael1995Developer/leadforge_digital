import { describe, expect, it } from "vitest";
import {
  detectReasons,
  firstAttemptAt,
  nextAttempt,
  type RecoveryFacts,
} from "./detect";

const NOW = new Date("2027-03-15T12:00:00Z");
const D = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

const base: RecoveryFacts = {
  now: NOW,
  productKey: "erp_juridico",
  exempt: false,
  hasLivePaid: false,
  everPaid: false,
  trialEndsAt: null,
  paymentOverdueSince: null,
  cancelRequestedAt: null,
  loginKnown: true,
  lastLoginAt: D(-1),
  boundSince: D(-60),
  onboardingAbandoned: false,
  inUse: true,
};
const reasons = (over: Partial<RecoveryFacts>) =>
  detectReasons({ ...base, ...over }).map((d) => d.reason);

describe("detecção de motivos de recuperação (057.1)", () => {
  it("cliente saudável não gera nada", () => {
    expect(reasons({})).toEqual([]);
  });

  it("teste terminando: só nos últimos 7 dias e só quem não pagou", () => {
    expect(reasons({ trialEndsAt: D(5) })).toEqual(["TRIAL_ENDING"]);
    expect(reasons({ trialEndsAt: D(8) })).toEqual([]);
    expect(reasons({ trialEndsAt: D(5), hasLivePaid: true })).toEqual([]);
  });

  it("teste vencido: até 30 dias depois e só quem nunca pagou", () => {
    expect(reasons({ trialEndsAt: D(-3) })).toEqual(["TRIAL_ENDED"]);
    expect(reasons({ trialEndsAt: D(-31) })).toEqual([]);
    expect(reasons({ trialEndsAt: D(-3), everPaid: true })).toEqual([]);
    expect(reasons({ trialEndsAt: D(-3), hasLivePaid: true })).toEqual([]);
  });

  it("pagamento pendente, cancelamento pedido e abandono do onboarding", () => {
    expect(reasons({ paymentOverdueSince: D(-2) })).toEqual([
      "PAYMENT_PENDING",
    ]);
    expect(reasons({ paymentOverdueSince: D(2) })).toEqual([]);
    expect(reasons({ cancelRequestedAt: D(-1), hasLivePaid: true })).toEqual([
      "CANCELED",
    ]);
    expect(reasons({ onboardingAbandoned: true })).toEqual([
      "ONBOARDING_ABANDONED",
    ]);
  });

  it("inativo: 30 dias sem acesso, só se o produto informa acesso e o cliente está em uso", () => {
    expect(reasons({ lastLoginAt: D(-29) })).toEqual([]);
    expect(reasons({ lastLoginAt: D(-31) })).toEqual(["INACTIVE"]);
    expect(reasons({ lastLoginAt: D(-31), loginKnown: false })).toEqual([]);
    expect(reasons({ lastLoginAt: D(-31), inUse: false })).toEqual([]);
    // Nunca entrou: conta pela data em que ganhou o produto.
    expect(reasons({ lastLoginAt: null, boundSince: D(-40) })).toEqual([
      "INACTIVE",
    ]);
  });

  it("isento nunca é detectado, mesmo com tudo vencido", () => {
    expect(
      reasons({
        exempt: true,
        trialEndsAt: D(-3),
        paymentOverdueSince: D(-5),
        onboardingAbandoned: true,
      }),
    ).toEqual([]);
  });

  it("o episódio tem chave estável pelo início do motivo", () => {
    const a = detectReasons({ ...base, paymentOverdueSince: D(-2) })[0]!;
    const b = detectReasons({ ...base, paymentOverdueSince: D(-2) })[0]!;
    const c = detectReasons({ ...base, paymentOverdueSince: D(-9) })[0]!;
    expect(a.episodeKey).toBe(b.episodeKey);
    expect(a.episodeKey).not.toBe(c.episodeKey);
  });
});

describe("próxima tentativa do episódio", () => {
  const rule = { delayDays: 2, maxAttempts: 3, intervalDays: 5 };
  const started = D(-10);

  it("espera o atraso da regra", () => {
    expect(firstAttemptAt(started, 2).getTime()).toBe(D(-8).getTime());
    expect(
      nextAttempt({ ...rule, now: NOW, startedAt: D(-1), sent: [] }),
    ).toBeNull();
    expect(
      nextAttempt({ ...rule, now: NOW, startedAt: started, sent: [] }),
    ).toBe(1);
  });

  it("respeita o intervalo mínimo e o máximo de tentativas", () => {
    expect(
      nextAttempt({
        ...rule,
        now: NOW,
        startedAt: started,
        sent: [{ attemptNumber: 1, sentAt: D(-3) }],
      }),
    ).toBeNull();
    expect(
      nextAttempt({
        ...rule,
        now: NOW,
        startedAt: started,
        sent: [{ attemptNumber: 1, sentAt: D(-6) }],
      }),
    ).toBe(2);
    expect(
      nextAttempt({
        ...rule,
        now: NOW,
        startedAt: started,
        sent: [
          { attemptNumber: 1, sentAt: D(-20) },
          { attemptNumber: 2, sentAt: D(-12) },
          { attemptNumber: 3, sentAt: D(-6) },
        ],
      }),
    ).toBeNull();
  });
});
