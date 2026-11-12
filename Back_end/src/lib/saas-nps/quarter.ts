/** Trimestre civil no formato "2026-Q4" (UTC), chave da pesquisa de satisfação. */

export function quarterOf(date: Date): string {
  const q = Math.floor(date.getUTCMonth() / 3) + 1;
  return `${date.getUTCFullYear()}-Q${q}`;
}

/** Dias mínimos de conta antes da primeira pesquisa (não incomodar quem chegou). */
export const NPS_MIN_ACCOUNT_DAYS = 14;

/** Classificação NPS: 9–10 promotor, 7–8 neutro, 0–6 detrator. */
export function npsCategory(
  score: number,
): "promoter" | "passive" | "detractor" {
  if (score >= 9) return "promoter";
  if (score >= 7) return "passive";
  return "detractor";
}

/** NPS de um conjunto de notas, de -100 a 100; `null` sem respostas. */
export function npsScore(scores: number[]): number | null {
  if (scores.length === 0) return null;
  const p = scores.filter((s) => npsCategory(s) === "promoter").length;
  const d = scores.filter((s) => npsCategory(s) === "detractor").length;
  return Math.round(((p - d) / scores.length) * 100);
}
