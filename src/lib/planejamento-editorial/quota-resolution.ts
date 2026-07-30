/**
 * Resolução das quantidades contratadas (Etapa 1 do wizard). Pura — sem
 * import de Prisma — pra ficar testável sem banco.
 */

import type { ContentQuotas, EditorialPlanItemFormat } from "./types";

export interface ManualQuotasOverride {
  posts?: number;
  carousels?: number;
  reels?: number;
  stories?: number;
  storiesMode?: "individual" | "sequence";
  storiesPerSequence?: number;
  postsPerWeek?: number;
}

export type EditableManualQuotas = Partial<
  ContentQuotas & { manuallyAdjusted: boolean }
>;

/**
 * Normaliza uma edição manual da Etapa 2. O select mostra "individual" por
 * padrão, então esse valor também precisa existir no estado enviado ao schema.
 * A origem é preservada quando já veio do contrato.
 */
export function applyManualQuotaPatch(
  current: EditableManualQuotas,
  patch: EditableManualQuotas,
  fromContract: boolean,
): EditableManualQuotas {
  return {
    ...current,
    storiesMode: current.storiesMode ?? "individual",
    source: current.source ?? (fromContract ? "contract" : "manual"),
    ...patch,
    manuallyAdjusted: true,
  };
}

/**
 * Combina o que veio do contrato (pode ser `null`/parcial) com o que o
 * usuário preencheu manualmente. NUNCA substitui uma quantidade ausente por
 * 0 — se nem contrato nem manual têm o número, a etapa 1 continua exigindo
 * preenchimento (o chamador decide o que fazer com `incomplete`).
 */
export function resolveContentQuotas(
  contractQuotas: Partial<ContentQuotas> | null | undefined,
  manualOverride: ManualQuotasOverride,
): {
  quotas: ContentQuotas | null;
  incomplete: (keyof ManualQuotasOverride)[];
} {
  const hasContract = Boolean(
    contractQuotas &&
      (contractQuotas.posts !== undefined ||
        contractQuotas.carousels !== undefined ||
        contractQuotas.reels !== undefined ||
        contractQuotas.stories !== undefined),
  );

  const merged: ManualQuotasOverride = {
    posts: manualOverride.posts ?? contractQuotas?.posts,
    carousels: manualOverride.carousels ?? contractQuotas?.carousels,
    reels: manualOverride.reels ?? contractQuotas?.reels,
    stories: manualOverride.stories ?? contractQuotas?.stories,
    storiesMode:
      manualOverride.storiesMode ?? contractQuotas?.storiesMode ?? "individual",
    storiesPerSequence:
      manualOverride.storiesPerSequence ?? contractQuotas?.storiesPerSequence,
    postsPerWeek: manualOverride.postsPerWeek ?? contractQuotas?.postsPerWeek,
  };

  const required: (keyof ManualQuotasOverride)[] = [
    "posts",
    "carousels",
    "reels",
    "stories",
  ];
  const incomplete = required.filter((key) => merged[key] === undefined);
  if (
    merged.storiesMode === "sequence" &&
    merged.storiesPerSequence === undefined
  ) {
    incomplete.push("storiesPerSequence");
  }

  if (incomplete.length > 0) {
    return { quotas: null, incomplete };
  }

  return {
    quotas: {
      posts: merged.posts!,
      carousels: merged.carousels!,
      reels: merged.reels!,
      stories: merged.stories!,
      storiesMode: merged.storiesMode!,
      storiesPerSequence: merged.storiesPerSequence,
      postsPerWeek: merged.postsPerWeek,
      source: hasContract ? "contract" : "manual",
    },
    incomplete: [],
  };
}

const FORMAT_TO_QUOTA_KEY: Record<
  EditorialPlanItemFormat,
  keyof Pick<ContentQuotas, "posts" | "carousels" | "reels" | "stories">
> = {
  POST_FEED: "posts",
  CARROSSEL: "carousels",
  REELS: "reels",
  STORY: "stories",
};

export interface QuotaWarning {
  format: EditorialPlanItemFormat;
  expected: number;
  actual: number;
}

/**
 * Avisos NÃO BLOQUEANTES quando uma exclusão na pré-visualização derruba a
 * contagem de um formato abaixo do contratado. Só considera itens marcados
 * `isContracted` (sazonal marcado como extra não conta pra essa checagem).
 */
export function checkQuotaAfterEdits(
  items: { format: EditorialPlanItemFormat; isContracted: boolean }[],
  quotas: ContentQuotas,
): QuotaWarning[] {
  const counts: Record<string, number> = {
    posts: 0,
    carousels: 0,
    reels: 0,
    stories: 0,
  };
  for (const item of items) {
    if (!item.isContracted) continue;
    const key = FORMAT_TO_QUOTA_KEY[item.format];
    counts[key] = (counts[key] ?? 0) + 1;
  }

  const warnings: QuotaWarning[] = [];
  for (const [format, key] of Object.entries(FORMAT_TO_QUOTA_KEY) as [
    EditorialPlanItemFormat,
    keyof ContentQuotas,
  ][]) {
    const expected = quotas[key] as number;
    const actual = counts[FORMAT_TO_QUOTA_KEY[format]] ?? 0;
    if (actual < expected) {
      warnings.push({ format, expected, actual });
    }
  }
  return warnings;
}
