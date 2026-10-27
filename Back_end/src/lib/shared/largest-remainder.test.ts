/**
 * Rateio por maiores restos — o util genérico tem de dar EXATAMENTE o mesmo
 * resultado que o `allocateRealCost` tinha antes da extração. A referência
 * abaixo é a cópia literal do corpo antigo (bolten-cost-accrual.ts, antes do
 * GOALS.2); a comparação roda sobre milhares de entradas geradas de forma
 * determinística (sem `Math.random`, nada de flake).
 */

import { describe, expect, it } from "vitest";
import { allocateRealCost } from "@backend/lib/external-addons/bolten-cost-accrual";
import { allocateLargestRemainder } from "./largest-remainder";

function referencia(
  totalCents: number,
  weights: readonly { key: string; weightCents: number }[],
): Map<string, number> {
  const result = new Map<string, number>();
  if (weights.length === 0) return result;
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) {
    throw new Error("Total real inválido para rateio.");
  }
  let effective = weights.map((w) => ({
    key: w.key,
    weight: Math.max(0, Math.round(w.weightCents)),
  }));
  let sum = effective.reduce((acc, w) => acc + w.weight, 0);
  if (sum === 0) {
    effective = effective.map((w) => ({ key: w.key, weight: 1 }));
    sum = effective.length;
  }
  const maxWeight = Math.max(...effective.map((w) => w.weight));
  if (totalCents * maxWeight > Number.MAX_SAFE_INTEGER) {
    throw new Error("Valores grandes demais para o rateio exato.");
  }
  const parts = effective.map((w) => {
    const numerator = totalCents * w.weight;
    return {
      key: w.key,
      base: Math.floor(numerator / sum),
      remainder: numerator % sum,
    };
  });
  let leftover = totalCents - parts.reduce((acc, p) => acc + p.base, 0);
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

/** Gerador determinístico (LCG) — mesma sequência em toda execução. */
function gerador(seed: number) {
  let s = seed >>> 0;
  return (max: number) => {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    return s % max;
  };
}

const sum = (m: Map<string, number>) =>
  [...m.values()].reduce((a, b) => a + b, 0);

describe("allocateLargestRemainder", () => {
  it("é idêntico à implementação anterior em 5.000 entradas", () => {
    const rand = gerador(20261023);
    for (let i = 0; i < 5_000; i++) {
      const total = rand(10_000_000);
      const n = 1 + rand(14);
      const weights = Array.from({ length: n }, (_, k) => ({
        // chaves únicas fora de ordem; pesos com empate, zero e fração
        key: `${String.fromCharCode(97 + ((k * 11) % 26))}${k}`,
        weightCents: rand(4) === 0 ? 0 : rand(5_000) + (rand(2) ? 0.5 : 0),
      }));
      const esperado = referencia(total, weights);
      const generico = allocateLargestRemainder(
        total,
        weights.map((w) => ({ key: w.key, weight: w.weightCents })),
      );
      expect([...generico.entries()]).toEqual([...esperado.entries()]);
      expect([...allocateRealCost(total, weights).entries()]).toEqual([
        ...esperado.entries(),
      ]);
      expect(sum(generico)).toBe(total);
    }
  });

  it("soma exata, sobra para o maior resto, empate pela chave", () => {
    const shares = allocateLargestRemainder(100, [
      { key: "b", weight: 1 },
      { key: "a", weight: 1 },
      { key: "c", weight: 1 },
    ]);
    expect(shares.get("a")).toBe(34);
    expect(shares.get("b")).toBe(33);
    expect(shares.get("c")).toBe(33);
    expect(sum(shares)).toBe(100);
  });

  it("pesos todos zero dividem por igual; sem chaves devolve vazio", () => {
    const shares = allocateLargestRemainder(10, [
      { key: "a", weight: 0 },
      { key: "b", weight: 0 },
    ]);
    expect([...shares.values()]).toEqual([5, 5]);
    expect(allocateLargestRemainder(10, []).size).toBe(0);
  });

  it("recusa total negativo, fracionário ou grande demais", () => {
    expect(() =>
      allocateLargestRemainder(-1, [{ key: "a", weight: 1 }]),
    ).toThrow("Total inválido para rateio.");
    expect(() =>
      allocateLargestRemainder(1.5, [{ key: "a", weight: 1 }]),
    ).toThrow();
    expect(() =>
      allocateLargestRemainder(Number.MAX_SAFE_INTEGER, [
        { key: "a", weight: 2 },
      ]),
    ).toThrow("Valores grandes demais para o rateio exato.");
  });

  it("allocateRealCost mantém a mensagem própria para total inválido", () => {
    expect(() => allocateRealCost(-1, [{ key: "a", weightCents: 1 }])).toThrow(
      "Total real inválido para rateio.",
    );
  });
});
