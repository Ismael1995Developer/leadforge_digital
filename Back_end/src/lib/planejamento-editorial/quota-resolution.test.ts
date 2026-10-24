import { describe, expect, it } from "vitest";
import {
  applyManualQuotaPatch,
  checkQuotaAfterEdits,
  resolveContentQuotas,
} from "./quota-resolution";
import type { ContentQuotas } from "./types";

describe("resolveContentQuotas", () => {
  it("resolve a partir do contrato quando as quantidades estão configuradas (cenário 1)", () => {
    const { quotas, incomplete } = resolveContentQuotas(
      {
        posts: 8,
        carousels: 2,
        reels: 4,
        stories: 12,
        storiesMode: "individual",
      },
      {},
    );

    expect(incomplete).toEqual([]);
    expect(quotas).toEqual({
      posts: 8,
      carousels: 2,
      reels: 4,
      stories: 12,
      storiesMode: "individual",
      storiesPerSequence: undefined,
      postsPerWeek: undefined,
      source: "contract",
    });
  });

  it("cai no fallback manual quando o contrato não tem quantidades configuradas (cenário 2)", () => {
    const { quotas, incomplete } = resolveContentQuotas(null, {
      posts: 6,
      carousels: 1,
      reels: 3,
      stories: 10,
      storiesMode: "individual",
    });

    expect(incomplete).toEqual([]);
    expect(quotas?.source).toBe("manual");
    expect(quotas?.posts).toBe(6);
  });

  it("nunca substitui uma quantidade ausente por 0 — reporta como incompleto", () => {
    const { quotas, incomplete } = resolveContentQuotas(null, { posts: 5 });

    expect(quotas).toBeNull();
    expect(incomplete).toEqual(
      expect.arrayContaining(["carousels", "reels", "stories"]),
    );
    expect(incomplete).not.toContain("posts");
  });

  it("manual sobrepõe contrato quando ambos preenchidos", () => {
    const { quotas } = resolveContentQuotas(
      {
        posts: 8,
        carousels: 2,
        reels: 4,
        stories: 12,
        storiesMode: "individual",
      },
      { posts: 10 },
    );

    expect(quotas?.posts).toBe(10);
    expect(quotas?.source).toBe("contract"); // ainda veio de contrato, só o post foi ajustado
  });

  it("exige storiesPerSequence quando o modo é sequência", () => {
    const { quotas, incomplete } = resolveContentQuotas(null, {
      posts: 1,
      carousels: 0,
      reels: 0,
      stories: 4,
      storiesMode: "sequence",
    });

    expect(quotas).toBeNull();
    expect(incomplete).toContain("storiesPerSequence");
  });
});

describe("checkQuotaAfterEdits (cenário 11 — edição antes de salvar)", () => {
  const quotas: ContentQuotas = {
    posts: 3,
    carousels: 0,
    reels: 1,
    stories: 2,
    storiesMode: "individual",
    source: "manual",
  };

  it("sem avisos quando as contagens batem com a quota", () => {
    const items = [
      { format: "POST_FEED" as const, isContracted: true },
      { format: "POST_FEED" as const, isContracted: true },
      { format: "POST_FEED" as const, isContracted: true },
      { format: "REELS" as const, isContracted: true },
      { format: "STORY" as const, isContracted: true },
      { format: "STORY" as const, isContracted: true },
    ];
    expect(checkQuotaAfterEdits(items, quotas)).toEqual([]);
  });

  it("avisa (não bloqueia) quando uma exclusão derruba a contagem abaixo do contratado", () => {
    const items = [
      { format: "POST_FEED" as const, isContracted: true },
      { format: "REELS" as const, isContracted: true },
      { format: "STORY" as const, isContracted: true },
    ];
    const warnings = checkQuotaAfterEdits(items, quotas);

    expect(warnings).toContainEqual({
      format: "POST_FEED",
      expected: 3,
      actual: 1,
    });
    expect(warnings).toContainEqual({
      format: "STORY",
      expected: 2,
      actual: 1,
    });
    expect(warnings.find((w) => w.format === "REELS")).toBeUndefined();
  });

  it("item extra (isContracted:false) não conta pra checagem de quota", () => {
    const items = [
      { format: "POST_FEED" as const, isContracted: true },
      { format: "POST_FEED" as const, isContracted: true },
      { format: "POST_FEED" as const, isContracted: true },
      { format: "REELS" as const, isContracted: false }, // extra — não cobre a quota
      { format: "STORY" as const, isContracted: true },
      { format: "STORY" as const, isContracted: true },
    ];
    const warnings = checkQuotaAfterEdits(items, quotas);
    expect(warnings).toContainEqual({
      format: "REELS",
      expected: 1,
      actual: 0,
    });
  });
});

describe("applyManualQuotaPatch (Etapa 2 do wizard 'Criar sem IA')", () => {
  it("preenche storiesMode e source por padrão na primeira edição", () => {
    const result = applyManualQuotaPatch({}, { posts: 8 }, false);

    expect(result).toMatchObject({
      posts: 8,
      storiesMode: "individual",
      source: "manual",
      manuallyAdjusted: true,
    });
  });

  it("usa source 'contract' quando as quantidades vieram do contrato", () => {
    const result = applyManualQuotaPatch({}, { posts: 8 }, true);
    expect(result.source).toBe("contract");
  });

  it("preserva o storiesMode/source já definidos em vez de sobrescrever", () => {
    const current = {
      storiesMode: "sequence" as const,
      source: "contract" as const,
    };
    const result = applyManualQuotaPatch(current, { posts: 5 }, false);

    expect(result.storiesMode).toBe("sequence");
    expect(result.source).toBe("contract");
  });

  it("sempre marca manuallyAdjusted como true após qualquer edição", () => {
    const result = applyManualQuotaPatch(
      { manuallyAdjusted: false },
      { carousels: 2 },
      false,
    );
    expect(result.manuallyAdjusted).toBe(true);
  });

  it("mescla o patch sobre o estado atual sem perder outros campos", () => {
    const current = { posts: 8, carousels: 2, reels: 4, stories: 12 };
    const result = applyManualQuotaPatch(current, { posts: 10 }, false);

    expect(result).toMatchObject({
      posts: 10,
      carousels: 2,
      reels: 4,
      stories: 12,
    });
  });
});
