/**
 * Detecção de oportunidades de recuperação (Feature-057.1). Regra pura: dados
 * os fatos de uma organização num produto, quais motivos estão valendo e desde
 * quando. Não grava nada, não envia nada.
 *
 * Um EPISÓDIO é a organização + o motivo + o início dele (`episodeKey`): as
 * tentativas se contam dentro dele. Quem regulariza (pagou, contratou, voltou a
 * usar, concluiu o onboarding) deixa de ser detectado, e o episódio acaba.
 * Isento nunca entra: não há cobrança a recuperar.
 */

export const RECOVERY_REASONS = [
  "TRIAL_ENDING",
  "TRIAL_ENDED",
  "PAYMENT_PENDING",
  "CANCELED",
  "INACTIVE",
  "ONBOARDING_ABANDONED",
] as const;
export type RecoveryReason = (typeof RECOVERY_REASONS)[number];

export const REASON_LABEL: Record<RecoveryReason, string> = {
  TRIAL_ENDING: "Teste terminando",
  TRIAL_ENDED: "Teste vencido sem contratar",
  PAYMENT_PENDING: "Pagamento pendente ou em atraso",
  CANCELED: "Assinatura cancelada",
  INACTIVE: "Cliente sem usar",
  ONBOARDING_ABANDONED: "Primeiros passos abandonados",
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const TRIAL_ENDING_DAYS = 7;
export const TRIAL_ENDED_WINDOW_DAYS = 30;
export const INACTIVE_DAYS = 30;

export interface RecoveryFacts {
  now: Date;
  productKey: string;
  /** Pacote concedido sem cobrança em vigor. */
  exempt: boolean;
  /** Assinatura em estado de quem já pagou e continua (inclui atraso). */
  hasLivePaid: boolean;
  /** Algum pagamento já foi confirmado. */
  everPaid: boolean;
  /** Fim do período de teste gravado (vigente ou vencido), se houve. */
  trialEndsAt: Date | null;
  /** Desde quando há cobrança vencida ou assinatura em atraso, se houver. */
  paymentOverdueSince: Date | null;
  /** Quando o cliente pediu o cancelamento (ainda no período pago). */
  cancelRequestedAt: Date | null;
  /** Último acesso conhecido; `loginKnown` = o produto informa acesso. */
  loginKnown: boolean;
  lastLoginAt: Date | null;
  /** Desde quando a organização tem o produto. */
  boundSince: Date;
  /** Primeiros passos incompletos e parados (regra de abandono da 052). */
  onboardingAbandoned: boolean;
  /** Em uso: teste vigente ou assinatura que continua. */
  inUse: boolean;
}

export interface Detected {
  reason: RecoveryReason;
  startedAt: Date;
  episodeKey: string;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

export function detectReasons(f: RecoveryFacts): Detected[] {
  if (f.exempt) return [];
  const out: Detected[] = [];
  const { now } = f;

  if (f.trialEndsAt && !f.hasLivePaid) {
    const toEnd = f.trialEndsAt.getTime() - now.getTime();
    if (toEnd > 0 && toEnd <= TRIAL_ENDING_DAYS * DAY_MS) {
      out.push({
        reason: "TRIAL_ENDING",
        startedAt: new Date(
          f.trialEndsAt.getTime() - TRIAL_ENDING_DAYS * DAY_MS,
        ),
        episodeKey: `trial-ending:${day(f.trialEndsAt)}`,
      });
    }
    const since = now.getTime() - f.trialEndsAt.getTime();
    if (
      since >= 0 &&
      since <= TRIAL_ENDED_WINDOW_DAYS * DAY_MS &&
      !f.everPaid
    ) {
      out.push({
        reason: "TRIAL_ENDED",
        startedAt: f.trialEndsAt,
        episodeKey: `trial-ended:${day(f.trialEndsAt)}`,
      });
    }
  }

  if (f.paymentOverdueSince && f.paymentOverdueSince <= now) {
    out.push({
      reason: "PAYMENT_PENDING",
      startedAt: f.paymentOverdueSince,
      episodeKey: `payment:${day(f.paymentOverdueSince)}`,
    });
  }

  if (f.cancelRequestedAt) {
    out.push({
      reason: "CANCELED",
      startedAt: f.cancelRequestedAt,
      episodeKey: `canceled:${day(f.cancelRequestedAt)}`,
    });
  }

  if (f.loginKnown && f.inUse) {
    const reference = f.lastLoginAt ?? f.boundSince;
    const idle = now.getTime() - reference.getTime();
    if (idle >= INACTIVE_DAYS * DAY_MS) {
      out.push({
        reason: "INACTIVE",
        startedAt: new Date(reference.getTime() + INACTIVE_DAYS * DAY_MS),
        episodeKey: `inactive:${day(reference)}`,
      });
    }
  }

  if (f.onboardingAbandoned) {
    out.push({
      reason: "ONBOARDING_ABANDONED",
      startedAt: f.boundSince,
      episodeKey: `onboarding:${day(f.boundSince)}`,
    });
  }
  return out;
}

/** Quando a regra pode começar a falar neste episódio. */
export function firstAttemptAt(startedAt: Date, delayDays: number): Date {
  return new Date(startedAt.getTime() + delayDays * DAY_MS);
}

/**
 * A próxima tentativa do episódio está devida? Respeita o atraso da regra, o
 * máximo de tentativas e o intervalo mínimo desde a última. Devolve o número da
 * tentativa (1, 2, …) ou `null`.
 */
export function nextAttempt(input: {
  now: Date;
  startedAt: Date;
  delayDays: number;
  maxAttempts: number;
  intervalDays: number;
  sent: ReadonlyArray<{ attemptNumber: number; sentAt: Date }>;
}): number | null {
  if (input.now < firstAttemptAt(input.startedAt, input.delayDays)) return null;
  const count = input.sent.length;
  if (count >= input.maxAttempts) return null;
  const last = [...input.sent].sort(
    (a, b) => b.sentAt.getTime() - a.sentAt.getTime(),
  )[0];
  if (
    last &&
    input.now.getTime() - last.sentAt.getTime() < input.intervalDays * DAY_MS
  ) {
    return null;
  }
  return count + 1;
}
