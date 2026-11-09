/**
 * Cota por métrica e contagem de assentos — funções puras.
 *
 * ATENÇÃO (concorrência): `checkQuota` decide com o consumo que recebeu. Ela
 * NÃO reserva cota. Duas requisições simultâneas podem ler o mesmo consumo e
 * passar as duas. Quando uma rota real for ligada (017.3+), a decisão e a
 * gravação têm de acontecer na MESMA transação, depois de um lock consultivo
 * por organização e métrica (`pg_advisory_xact_lock(hashtext('quota:' ||
 * organização || ':' || métrica))`, na ordem de `saas-billing/locks.ts`), com a
 * contagem relida dentro do lock. Isso não existe aqui de propósito: seria I/O.
 */

import type { TrustedUsage, TrustedUsageSource } from "./types";

const TRUSTED_KEY = Symbol.for("leadforge.saas-entitlements.trusted-usage");

/**
 * Marca um consumo medido pelo servidor. Quem chama é responsável por tê-lo
 * contado ao vivo (`count`, `SUM`, livro mensal). Não valida o valor: a
 * validação fica na decisão, que falha fechada.
 */
export function trustedUsage(
  metric: string,
  value: number,
  source: TrustedUsageSource,
): TrustedUsage {
  return Object.freeze({
    [TRUSTED_KEY]: true,
    metric,
    value,
    source,
  }) as unknown as TrustedUsage;
}

export function isTrustedUsage(value: unknown): value is TrustedUsage {
  if (typeof value !== "object" || value === null) return false;
  return (value as Record<symbol, unknown>)[TRUSTED_KEY] === true;
}

/** Inteiro finito ≥ 0. Infinity, NaN, negativo e fração não são cota válida. */
export function isCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0
  );
}

export type QuotaVerdict =
  | "ok"
  | "cap_missing"
  | "cap_invalid"
  | "not_included"
  | "usage_invalid"
  | "delta_invalid"
  | "exceeded";

/**
 * Cabe `delta` a mais em `used` sem passar de `cap`?
 * Teto ausente ou inválido NUNCA vira "ilimitado". Teto 0 = não incluído.
 */
export function checkQuota(input: {
  cap: unknown;
  used: unknown;
  delta: unknown;
}): QuotaVerdict {
  if (input.cap === undefined || input.cap === null) return "cap_missing";
  if (!isCount(input.cap)) return "cap_invalid";
  if (!isCount(input.delta) || input.delta < 1) return "delta_invalid";
  if (!isCount(input.used)) return "usage_invalid";
  if (input.cap === 0) return "not_included";
  return input.used + input.delta > input.cap ? "exceeded" : "ok";
}

export interface SeatMember {
  kind: "HUMAN" | "AI";
  active: boolean;
  isMaster: boolean;
}

export interface SeatInvite {
  acceptedAt: Date | null;
  revokedAt: Date | null;
  expiresAt: Date | null;
}

/**
 * Assentos da métrica `users` (D35, recomendação ainda não confirmada pelo
 * proprietário): contam o titular e os membros humanos ativos; agente de IA e
 * Master não contam. Convite pendente (nem aceito, nem revogado, nem vencido)
 * RESERVA assento, para não aceitar dez convites num teto de três. Convite
 * aceito já é membro e não conta duas vezes.
 */
export function countSeats(
  members: readonly SeatMember[],
  invites: readonly SeatInvite[],
  now: Date,
): number {
  const active = members.filter(
    (m) => m.kind === "HUMAN" && m.active && !m.isMaster,
  ).length;
  const pending = invites.filter(
    (i) =>
      i.acceptedAt === null &&
      i.revokedAt === null &&
      (i.expiresAt === null || i.expiresAt.getTime() > now.getTime()),
  ).length;
  return active + pending;
}
