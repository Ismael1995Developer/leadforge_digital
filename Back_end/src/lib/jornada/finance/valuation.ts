/**
 * Apuração financeira de UMA TaskTimeEntry (Fase 9.3B) — função PURA, sem
 * I/O: recebe a entry (já classificada em regular/overtime pela Fase 8.5) e
 * as taxas já resolvidas, devolve custo/faturável/margem em centavos.
 *
 * Cálculo inteiro baseado em SEGUNDOS, arredondado em centavos no nível da
 * entry — nunca converte pra hora decimal antes de arredondar (perderia
 * precisão e criaria arredondamento não-determinístico ao somar depois).
 *
 * Fase 9.3B hardening: toda a aritmética monetária (segundos × centavos/hora,
 * escala por basis points de hora extra, soma regular+overtime) roda em
 * BigInt de ponta a ponta — `number` nunca participa de uma multiplicação
 * monetária. `TaskTimeEntry.seconds` é `Int` (até ~2^31) e `costCentsPerHour`/
 * `billableCentsPerHour` não têm teto no Zod: o produto dos dois pode
 * ultrapassar `Number.MAX_SAFE_INTEGER` (2^53-1) mesmo em cenários plausíveis
 * de erro de digitação (ex.: um zero a mais na taxa) — em `number` isso
 * corromperia o valor silenciosamente; em BigInt o produto fica exato e só
 * vira `number` depois de validado (`toSafeCents`).
 *
 * Tempo NÃO CLASSIFICADO (regularSeconds/overtimeSeconds nulos — histórico
 * anterior à Fase 8.5, ou lançamento sem classificação) nunca é convertido
 * em custo/faturável: mostrado só em `unclassifiedSeconds`, exatamente o
 * mesmo princípio de "não inventar" já usado em lib/jornada/repository.ts.
 */

import type { EntryValuationInput, EntryValuation } from "./types";

// `BigInt(3600)` em vez do literal `3600n` — o target do tsconfig (ES2017)
// não suporta a sintaxe de literal BigInt na compilação; a função `BigInt()`
// funciona em qualquer target (é uma chamada normal, não sintaxe nova).
const HOUR_SECONDS = BigInt(3600);
const BASIS_POINTS_SCALE = BigInt(10000);
const MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Arredondamento "round half away from zero" em BigInt puro (mesmo
 * comportamento de `Math.round` pra operandos não-negativos, que é o único
 * caso deste domínio: segundos/centavos/basis points nunca são negativos) —
 * nunca passa por float, nem no meio do cálculo.
 */
function roundDivBigInt(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * BigInt(2) >= denominator ? quotient + BigInt(1) : quotient;
}

/**
 * Converte um BigInt de centavos pra `number` SÓ depois de confirmar que
 * cabe inteiro em `Number.MAX_SAFE_INTEGER` — validação do resultado final
 * antes da conversão (Fase 9.3B hardening): nunca deixa passar silenciosamente
 * um valor monetário que perderia precisão ao virar float.
 */
function toSafeCents(value: bigint): number {
  if (value > MAX_SAFE_CENTS) {
    throw new RangeError(
      `Valor monetário (${value.toString()} centavos) ultrapassa Number.MAX_SAFE_INTEGER — cálculo abortado antes de perder precisão. Confira a taxa configurada (costCentsPerHour/billableCentsPerHour).`,
    );
  }
  return Number(value);
}

/** round(seconds * centsPerHourBig / 3600), em BigInt — só o CHAMADOR decide
 *  quando converter pra number (permite somar regular+overtime ainda em
 *  BigInt antes de validar/converter o total). */
function centsForSecondsBig(seconds: number, centsPerHourBig: bigint): bigint {
  return roundDivBigInt(BigInt(seconds) * centsPerHourBig, HOUR_SECONDS);
}

/** Taxa de hora extra em BigInt: `laborRateCents` sem alteração quando não
 *  há multiplier configurado (nunca inventa adicional); `round(laborRateCents
 *  * basisPoints / 10000)` quando há. */
function overtimeRateBig(
  laborRateCents: number,
  overtimeMultiplierBasisPoints: number | null,
): bigint {
  const laborRateBig = BigInt(laborRateCents);
  if (overtimeMultiplierBasisPoints == null) return laborRateBig;
  return roundDivBigInt(
    laborRateBig * BigInt(overtimeMultiplierBasisPoints),
    BASIS_POINTS_SCALE,
  );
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
    const laborRateBig = BigInt(input.laborRateCents);
    const regularCostBig = centsForSecondsBig(regularSeconds, laborRateBig);
    // Multiplier aplicado SÓ na parcela overtime — nunca na regular, nunca
    // inventado quando overtimeMultiplierBasisPoints é null (sem adicional).
    const overtimeCostBig = centsForSecondsBig(
      overtimeSeconds,
      overtimeRateBig(
        input.laborRateCents,
        input.overtimeMultiplierBasisPoints,
      ),
    );
    // Soma ainda em BigInt — cada parcela pode caber em Number.MAX_SAFE_INTEGER
    // isoladamente e a SOMA ainda assim ultrapassar; só valida/converte o
    // resultado FINAL.
    laborCostCents = toSafeCents(regularCostBig + overtimeCostBig);
  }

  // Faturável não tem conceito de "hora extra" (BillableRate não tem
  // multiplier — o cliente não paga mais por causa do adicional interno do
  // colaborador): uma taxa só, aplicada ao tempo classificado (regular+overtime).
  const billableAmountCents =
    input.billableRateCents != null
      ? toSafeCents(
          centsForSecondsBig(
            regularSeconds + overtimeSeconds,
            BigInt(input.billableRateCents),
          ),
        )
      : null;

  // Subtração de dois `number` já validados como seguros — nunca reintroduz
  // risco de overflow (a diferença de dois inteiros seguros é sempre segura).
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
