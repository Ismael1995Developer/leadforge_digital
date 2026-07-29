/**
 * Conversão determinística de percentuais em quantidades inteiras (Etapa 3 do
 * wizard sem IA) e distribuição intercalada dessas quantidades numa sequência
 * — usado tanto para pilares (percentual → contagem) quanto para formatos
 * (contagem → sequência intercalada, evitando agrupar o mesmo pilar/formato
 * em sequência). Pura, sem I/O, 100% determinística: mesma entrada sempre
 * produz a mesma saída (nunca usa `Math.random`).
 */

export interface WeightedKey {
  key: string;
  percentage: number;
}

/**
 * Método dos maiores restos: cada chave recebe `floor(percentual/100 * total)`,
 * e as sobras (total - soma dos floors) vão, uma a uma, para as chaves com
 * maior resto fracionário — empate resolvido pela ordem de entrada (nunca
 * aleatório). Garante que a soma das quantidades finais seja EXATAMENTE
 * `total`, mesmo com percentuais que não dividem exato (33.33/33.33/33.34).
 */
export function allocateCounts(
  distribution: WeightedKey[],
  total: number,
): Record<string, number> {
  if (distribution.length === 0 || total <= 0) return {};

  const exact = distribution.map((d) => ({
    key: d.key,
    raw: (d.percentage / 100) * total,
  }));
  const floors = exact.map((e) => ({
    key: e.key,
    count: Math.floor(e.raw),
    remainder: e.raw - Math.floor(e.raw),
  }));

  const allocated = floors.reduce((sum, f) => sum + f.count, 0);
  let leftover = total - allocated;

  // Maior resto primeiro; empate mantém a ordem original de entrada (índice
  // como critério de desempate estável, nunca aleatório).
  const order = floors
    .map((f, index) => ({ ...f, index }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);

  const result: Record<string, number> = {};
  for (const f of floors) result[f.key] = f.count;

  for (let i = 0; leftover > 0 && i < order.length; i++, leftover--) {
    const key = order[i]!.key;
    result[key] = (result[key] ?? 0) + 1;
  }

  return result;
}

/**
 * Transforma `{chave: quantidade}` numa sequência de comprimento
 * `soma(quantidades)` intercalando as chaves em round-robin (nunca agrupa
 * todas as ocorrências de uma chave seguidas) — a ordem de `order` define a
 * prioridade de intercalação. Determinística.
 */
export function sequenceByCounts(
  counts: Record<string, number>,
  order: string[],
): string[] {
  const remaining = new Map(order.map((key) => [key, counts[key] ?? 0]));
  const total = [...remaining.values()].reduce((s, c) => s + c, 0);
  const sequence: string[] = [];

  while (sequence.length < total) {
    let placedThisRound = false;
    for (const key of order) {
      const left = remaining.get(key) ?? 0;
      if (left <= 0) continue;
      sequence.push(key);
      remaining.set(key, left - 1);
      placedThisRound = true;
    }
    // Segurança: se por algum motivo nada foi colocado nesta rodada (não
    // deveria acontecer, já que `total` reflete exatamente as sobras), evita
    // loop infinito.
    if (!placedThisRound) break;
  }

  return sequence;
}
