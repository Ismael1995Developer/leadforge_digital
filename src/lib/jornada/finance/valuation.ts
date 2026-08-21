/**
 * Apuração financeira de UMA TaskTimeEntry (Fase 9.3B) — função PURA, sem
 * I/O: recebe a entry (já classificada em regular/overtime pela Fase 8.5) e
 * as taxas já resolvidas, devolve custo/faturável/margem em centavos.
 *
 * Cálculo inteiro baseado em SEGUNDOS, arredondado em centavos no nível da
 * entry — nunca converte pra hora decimal antes de arredondar (perderia
 * precisão e criaria arredondamento não-determinístico ao somar depois).
 *
 * Tempo NÃO CLASSIFICADO (regularSeconds/overtimeSeconds nulos — histórico
 * anterior à Fase 8.5, ou lançamento sem classificação) nunca é convertido
 * em custo/faturável: mostrado só em `unclassifiedSeconds`, exatamente o
 * mesmo princípio de "não inventar" já usado em lib/jornada/repository.ts.
 */

import type { EntryValuationInput, EntryValuation } from "./types";

/** round(seconds * centsPerHour / 3600) — inteiro, sem passar por hora decimal. */
function centsForSeconds(seconds: number, centsPerHour: number): number {
  return Math.round((seconds * centsPerHour) / 3600);
}

export function valuateEntry(input: EntryValuationInput): EntryValuation {
  const classified =
    input.regularSeconds != null && input.overtimeSeconds != null;

  const regularSeconds = classified ? (input.regularSeconds ?? 0) : 0;
  const overtimeSeconds = classified ? (input.overtimeSeconds ?? 0) : 0;
  const unclassifiedSeconds = classified ? 0 : input.seconds;

  const overtimeMultiplier =
    input.overtimeMultiplierBasisPoints != null
      ? input.overtimeMultiplierBasisPoints / 10000
      : null;

  let laborCostCents: number | null = null;
  if (input.laborRateCents != null) {
    const regularCostCents = centsForSeconds(
      regularSeconds,
      input.laborRateCents,
    );
    // Multiplier aplicado SÓ na parcela overtime — nunca na regular, nunca
    // inventado quando overtimeMultiplierBasisPoints é null (sem adicional).
    const overtimeRateCents =
      input.overtimeMultiplierBasisPoints != null
        ? Math.round(
            (input.laborRateCents * input.overtimeMultiplierBasisPoints) /
              10000,
          )
        : input.laborRateCents;
    const overtimeCostCents = centsForSeconds(
      overtimeSeconds,
      overtimeRateCents,
    );
    laborCostCents = regularCostCents + overtimeCostCents;
  }

  // Faturável não tem conceito de "hora extra" (BillableRate não tem
  // multiplier — o cliente não paga mais por causa do adicional interno do
  // colaborador): uma taxa só, aplicada ao tempo classificado (regular+overtime).
  const billableAmountCents =
    input.billableRateCents != null
      ? centsForSeconds(
          regularSeconds + overtimeSeconds,
          input.billableRateCents,
        )
      : null;

  const grossMarginCents =
    laborCostCents != null && billableAmountCents != null
      ? billableAmountCents - laborCostCents
      : null;

  return {
    regularSeconds,
    overtimeSeconds,
    unclassifiedSeconds,
    laborRateCents: input.laborRateCents,
    overtimeMultiplier,
    laborCostCents,
    billableRateCents: input.billableRateCents,
    billableAmountCents,
    grossMarginCents,
  };
}
