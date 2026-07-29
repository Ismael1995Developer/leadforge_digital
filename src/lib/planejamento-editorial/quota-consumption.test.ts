import { describe, expect, it } from "vitest";
import { applySeasonalToQuota } from "./quota-consumption";
import type { ContentQuotas, EditorialPlanItemDraft } from "./types";

const quotas: ContentQuotas = {
  posts: 3,
  carousels: 0,
  reels: 0,
  stories: 0,
  storiesMode: "individual",
  source: "manual",
};

function makeItem(
  overrides: Partial<EditorialPlanItemDraft> = {},
): EditorialPlanItemDraft {
  return {
    date: "2026-05-10",
    format: "POST_FEED",
    channel: "INSTAGRAM",
    pillar: "Datas sazonais",
    title: "Dia das Mães",
    hashtags: [],
    isContracted: true,
    status: "RASCUNHO",
    manuallyAdded: false,
    position: 0,
    ...overrides,
  };
}

describe("applySeasonalToQuota", () => {
  it("conteúdo sazonal dentro do contrato decrementa a quota do formato (cenário 7)", () => {
    const items = [
      makeItem({ seasonalDateId: "2026-05-10:dia-das-maes" }),
      makeItem({ seasonalDateId: undefined }), // não-sazonal, não deve ser tocado
    ];

    const { remaining, items: next } = applySeasonalToQuota(
      items,
      quotas,
      true,
    );

    expect(remaining.posts).toBe(2); // 3 - 1 sazonal
    expect(next[0]?.isContracted).toBe(true);
    expect(next[1]?.isContracted).toBe(true); // item não-sazonal não é alterado
  });

  it("conteúdo sazonal como extra não mexe na quota e marca isContracted:false (cenário 8)", () => {
    const items = [makeItem({ seasonalDateId: "2026-05-10:dia-das-maes" })];

    const { remaining, items: next } = applySeasonalToQuota(
      items,
      quotas,
      false,
    );

    expect(remaining.posts).toBe(3); // quota intocada
    expect(next[0]?.isContracted).toBe(false);
  });

  it("nunca deixa a quota restante ficar negativa mesmo com sazonais em excesso", () => {
    const items = [
      makeItem({ seasonalDateId: "a" }),
      makeItem({ seasonalDateId: "b" }),
      makeItem({ seasonalDateId: "c" }),
      makeItem({ seasonalDateId: "d" }), // 4º sazonal, quota já esgotada em 3
    ];

    const { remaining } = applySeasonalToQuota(items, quotas, true);
    expect(remaining.posts).toBe(0);
  });

  it("itens sem data sazonal nunca são afetados, independente da flag", () => {
    const items = [makeItem({ seasonalDateId: undefined, isContracted: true })];
    const { items: next } = applySeasonalToQuota(items, quotas, false);
    expect(next[0]?.isContracted).toBe(true);
  });
});
