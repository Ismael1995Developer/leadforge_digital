/**
 * Como conteúdo sazonal interage com a quantidade contratada (Etapa 4 do
 * wizard: "conta dentro da quota" vs "extra"). Pura.
 */

import type {
  ContentQuotas,
  EditorialPlanItemDraft,
  EditorialPlanItemFormat,
} from "./types";

const FORMAT_TO_QUOTA_KEY: Record<
  EditorialPlanItemFormat,
  keyof Pick<ContentQuotas, "posts" | "carousels" | "reels" | "stories">
> = {
  POST_FEED: "posts",
  CARROSSEL: "carousels",
  REELS: "reels",
  STORY: "stories",
};

export interface QuotaConsumptionResult {
  /** Quota restante por formato depois de descontar os itens sazonais que contam. */
  remaining: Record<
    keyof Pick<ContentQuotas, "posts" | "carousels" | "reels" | "stories">,
    number
  >;
  /** Itens com `isContracted` recalculado. */
  items: EditorialPlanItemDraft[];
}

/**
 * Aplica a decisão "conta na quota" (padrão) ou "é extra" a uma lista de
 * itens vinculados a data sazonal. Quando conta, decrementa a quota
 * disponível do formato (nunca abaixo de 0 — o excedente simplesmente reduz
 * quanto sobra pro restante do mês, não gera número negativo). Quando é
 * extra, marca `isContracted:false` e não mexe na quota.
 */
export function applySeasonalToQuota(
  items: EditorialPlanItemDraft[],
  quotas: ContentQuotas,
  countsTowardQuota: boolean,
): QuotaConsumptionResult {
  const remaining: QuotaConsumptionResult["remaining"] = {
    posts: quotas.posts,
    carousels: quotas.carousels,
    reels: quotas.reels,
    stories: quotas.stories,
  };

  const nextItems = items.map((item) => {
    const isSeasonal = Boolean(item.seasonalDateId);
    if (!isSeasonal) return item;

    if (!countsTowardQuota) {
      return { ...item, isContracted: false };
    }

    const key = FORMAT_TO_QUOTA_KEY[item.format];
    if (remaining[key] > 0) remaining[key] -= 1;
    return { ...item, isContracted: true };
  });

  return { remaining, items: nextItems };
}
