/**
 * Rateio de um total INTEIRO por pesos, pelo método dos maiores restos — puro,
 * sem dependência de domínio. A soma das partes é sempre o total exato.
 *
 * Extraído de `allocateRealCost` (`lib/external-addons/bolten-cost-accrual.ts`,
 * que agora só o reaproveita) para que outros domínios (Metas) não dependam de
 * um módulo de provider. O comportamento é o mesmo, unidade a unidade.
 */

export interface LargestRemainderWeight {
  key: string;
  /** Peso relativo; arredondado ao inteiro e limitado a >= 0. */
  weight: number;
}

/**
 * Cada chave recebe `⌊total × peso ÷ Σpesos⌋` e as unidades que sobram vão,
 * uma a uma, para as chaves de maior resto; empate resolvido pela chave em
 * ordem crescente (determinístico). Com Σpesos = 0, divide por igual pelo
 * mesmo método. Sem chaves, devolve vazio — não há onde alocar.
 */
export function allocateLargestRemainder(
  total: number,
  weights: readonly LargestRemainderWeight[],
): Map<string, number> {
  const result = new Map<string, number>();
  if (weights.length === 0) return result;
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new Error("Total inválido para rateio.");
  }

  let effective = weights.map((w) => ({
    key: w.key,
    weight: Math.max(0, Math.round(w.weight)),
  }));
  let sum = effective.reduce((acc, w) => acc + w.weight, 0);
  if (sum === 0) {
    effective = effective.map((w) => ({ key: w.key, weight: 1 }));
    sum = effective.length;
  }
  // Inteiros exatos: o produto total × peso tem de caber em 2^53.
  const maxWeight = Math.max(...effective.map((w) => w.weight));
  if (total * maxWeight > Number.MAX_SAFE_INTEGER) {
    throw new Error("Valores grandes demais para o rateio exato.");
  }

  const parts = effective.map((w) => {
    const numerator = total * w.weight;
    return {
      key: w.key,
      base: Math.floor(numerator / sum),
      remainder: numerator % sum,
    };
  });
  let leftover = total - parts.reduce((acc, p) => acc + p.base, 0);
  const order = [...parts].sort((a, b) =>
    a.remainder === b.remainder
      ? a.key.localeCompare(b.key)
      : b.remainder - a.remainder,
  );
  const extra = new Map<string, number>();
  for (const part of order) {
    if (leftover <= 0) break;
    extra.set(part.key, 1);
    leftover -= 1;
  }
  for (const part of parts) {
    result.set(part.key, part.base + (extra.get(part.key) ?? 0));
  }
  return result;
}
