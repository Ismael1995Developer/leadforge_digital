/**
 * Reconciliação entre o que foi confirmado no wizard (quantidades exatas) e o
 * que a IA de fato devolveu. O schema da tool (`ai.ts`) já pede as
 * quantidades certas, mas isso é uma forte sugestão pro modelo, não uma
 * garantia — esta é a fonte de verdade real. Pura.
 */

import type { ContentQuotas, EditorialPlanItemFormat } from "./types";

export interface PlanDraftCounts {
  posts: number;
  carousels: number;
  reels: number;
  stories: number;
}

export interface QuantityMismatch {
  format: EditorialPlanItemFormat;
  expected: number;
  actual: number;
}

export interface ReconciliationResult {
  ok: boolean;
  mismatches: QuantityMismatch[];
}

const FORMAT_TO_COUNT_KEY: Record<
  EditorialPlanItemFormat,
  keyof PlanDraftCounts
> = {
  POST_FEED: "posts",
  CARROSSEL: "carousels",
  REELS: "reels",
  STORY: "stories",
};

/** Confere se o rascunho da IA bate exatamente com as quantidades confirmadas. */
export function reconcileQuantities(
  expected: ContentQuotas,
  draft: PlanDraftCounts,
): ReconciliationResult {
  const mismatches: QuantityMismatch[] = [];

  for (const [format, key] of Object.entries(FORMAT_TO_COUNT_KEY) as [
    EditorialPlanItemFormat,
    keyof PlanDraftCounts,
  ][]) {
    const expectedCount = expected[key as keyof ContentQuotas] as number;
    const actualCount = draft[key];
    if (expectedCount !== actualCount) {
      mismatches.push({ format, expected: expectedCount, actual: actualCount });
    }
  }

  return { ok: mismatches.length === 0, mismatches };
}

export type RetryDecision = "retry" | "fail";

/** Decide se vale tentar uma correção (só uma vez) ou desistir. */
export function decideRetryAction(
  result: ReconciliationResult,
  attemptNumber: number,
  maxAttempts = 2,
): RetryDecision {
  if (result.ok) return "fail"; // nada a decidir — chamador não deveria nem chamar aqui
  return attemptNumber < maxAttempts ? "retry" : "fail";
}

/** Mensagem PT-BR pronta pro turno corretivo enviado de volta à IA. */
export function buildCorrectiveMessage(mismatches: QuantityMismatch[]): string {
  const labels: Record<EditorialPlanItemFormat, string> = {
    POST_FEED: "posts",
    CARROSSEL: "carrosséis",
    REELS: "reels",
    STORY: "stories",
  };
  const details = mismatches
    .map(
      (m) =>
        `${labels[m.format]}: pedido ${m.expected}, você retornou ${m.actual}`,
    )
    .join("; ");
  return (
    `As quantidades não bateram exatamente com o contratado (${details}). ` +
    `Gere novamente o array completo de cada formato divergente, respeitando ` +
    `EXATAMENTE as quantidades pedidas — nem mais, nem menos.`
  );
}
