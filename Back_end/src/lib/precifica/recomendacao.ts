/**
 * LeadForge Precifica — Fase 6: recomendação de serviço/combo POR REGRAS a
 * partir de necessidades + orçamento (§12). Função pura, testável — recebe
 * os itens do catálogo já resolvidos (ver lib/crm/repository.ts), não acessa
 * banco. A IA continua opcional em outros fluxos (combo-ai.ts gera combos
 * novos), mas a recomendação para um cliente específico é sempre por regra
 * determinística e o preço é sempre o do motor oficial.
 */

export interface RecommendableItem {
  id: string;
  name: string;
  kind: "service" | "combo";
  /** Áreas técnicas cobertas — um serviço tem 1; um combo tem a união das dos seus serviços. */
  technicalAreaIds: string[];
  idealPrice: number | null;
  minPrice: number | null;
}

export interface RecommendationEntry {
  item: RecommendableItem;
  /** 0-100: quantas das necessidades esse item cobre. */
  compatibilityPct: number;
  matchedAreaIds: string[];
  /** true quando idealPrice > orçamento informado (sem orçamento, sempre false). */
  overBudget: boolean;
}

export interface RecommendationResult {
  /** Ordenado por compatibilidade desc, depois preço asc. Só itens com compatibilidade > 0. */
  entries: RecommendationEntry[];
  /** Melhor entrada que cabe no orçamento — null se não houver orçamento ou nenhuma couber. */
  reducedAlternative: RecommendationEntry | null;
}

/** Recomenda serviços/combos por regras: compatibilidade de área + piso de orçamento. */
export function recommend(
  items: RecommendableItem[],
  neededAreaIds: string[],
  budgetMonthly: number | null,
): RecommendationResult {
  const neededSet = new Set(neededAreaIds);

  const entries: RecommendationEntry[] = items
    .map((item) => {
      const matchedAreaIds = [
        ...new Set(item.technicalAreaIds.filter((a) => neededSet.has(a))),
      ];
      const compatibilityPct =
        neededSet.size > 0
          ? Math.round((matchedAreaIds.length / neededSet.size) * 100)
          : 0;
      const overBudget =
        budgetMonthly != null &&
        item.idealPrice != null &&
        item.idealPrice > budgetMonthly;
      return { item, compatibilityPct, matchedAreaIds, overBudget };
    })
    .filter((e) => e.compatibilityPct > 0)
    .sort((a, b) => {
      if (b.compatibilityPct !== a.compatibilityPct) {
        return b.compatibilityPct - a.compatibilityPct;
      }
      return (a.item.idealPrice ?? Infinity) - (b.item.idealPrice ?? Infinity);
    });

  const reducedAlternative =
    budgetMonthly != null ? (entries.find((e) => !e.overBudget) ?? null) : null;

  return { entries, reducedAlternative };
}
