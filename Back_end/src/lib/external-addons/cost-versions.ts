/**
 * Vigência do custo de um recurso externo (Feature-068.2, E1) — funções PURAS.
 *
 * Intervalo [effectiveFrom, effectiveTo): início inclusivo, fim exclusivo;
 * `effectiveTo` nulo = vigência aberta. Fora de qualquer vigência o custo é
 * DESCONHECIDO (`null`): nunca zero e nunca o custo atual "puxado" para trás.
 */

import type { ExternalAddonCostBillingMode, Prisma } from "@prisma/client";

export interface CostPeriod {
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

/** Campos que definem o custo — mudar qualquer um abre uma vigência nova. */
export interface CostFields {
  costAmount: number;
  costCurrency: string;
  exchangeRateToBRL: number;
  costBillingMode: ExternalAddonCostBillingMode;
  capacityUnits: number | null;
}

/** Vigência que cobre `at`, ou `null` (custo desconhecido naquele instante). */
export function findCostVersionAt<T extends CostPeriod>(
  versions: readonly T[],
  at: Date,
): T | null {
  const instant = at.getTime();
  for (const version of versions) {
    if (version.effectiveFrom.getTime() > instant) continue;
    if (version.effectiveTo && version.effectiveTo.getTime() <= instant) {
      continue;
    }
    return version;
  }
  return null;
}

// Mesmas escalas das colunas Decimal: custo (12,2) e câmbio (18,6).
const sameAmount = (a: number, b: number) =>
  Math.round(a * 100) === Math.round(b * 100);
const sameRate = (a: number, b: number) =>
  Math.round(a * 1_000_000) === Math.round(b * 1_000_000);

/** O custo efetivo mudou? (descrição, preço de venda etc. não contam) */
export function costFieldsDiffer(a: CostFields, b: CostFields): boolean {
  return (
    !sameAmount(a.costAmount, b.costAmount) ||
    a.costCurrency !== b.costCurrency ||
    !sameRate(a.exchangeRateToBRL, b.exchangeRateToBRL) ||
    a.costBillingMode !== b.costBillingMode ||
    (a.capacityUnits ?? null) !== (b.capacityUnits ?? null)
  );
}

/**
 * Início da próxima vigência: agora, mas sempre DEPOIS do início da aberta
 * (duas edições no mesmo milissegundo não podem gerar intervalo vazio, que o
 * CHECK do banco recusa).
 */
export function nextEffectiveFrom(now: Date, open: CostPeriod | null): Date {
  if (!open) return now;
  const floor = open.effectiveFrom.getTime() + 1;
  return new Date(Math.max(now.getTime(), floor));
}

/**
 * Primeira vigência de um recurso NOVO, para a escrita aninhada
 * (`externalAddon.create({ data: { ..., costVersions: { create } } })`): o
 * recurso e a vigência nascem no mesmo comando, ou nenhum dos dois.
 */
export function initialCostVersionData(
  fields: CostFields,
  actorId: string | null,
  at: Date = new Date(),
): Prisma.ExternalAddonCostVersionCreateWithoutExternalAddonInput {
  return {
    ...fields,
    effectiveFrom: at,
    source: "CREATE",
    createdById: actorId,
  };
}
