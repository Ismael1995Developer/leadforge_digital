import { describe, expect, it } from "vitest";
import {
  buildCorrectiveMessage,
  decideRetryAction,
  reconcileQuantities,
} from "./reconciliation";
import type { ContentQuotas } from "./types";

const quotas: ContentQuotas = {
  posts: 8,
  carousels: 2,
  reels: 4,
  stories: 12,
  storiesMode: "individual",
  source: "manual",
};

describe("reconcileQuantities", () => {
  it("ok:true quando as contagens batem exatamente com o contratado (cenário 3/4)", () => {
    const result = reconcileQuantities(quotas, {
      posts: 8,
      carousels: 2,
      reels: 4,
      stories: 12,
    });
    expect(result.ok).toBe(true);
    expect(result.mismatches).toEqual([]);
  });

  it("reporta cada formato divergente com o esperado e o real (cenário 4)", () => {
    const result = reconcileQuantities(quotas, {
      posts: 7,
      carousels: 2,
      reels: 5,
      stories: 12,
    });

    expect(result.ok).toBe(false);
    expect(result.mismatches).toContainEqual({
      format: "POST_FEED",
      expected: 8,
      actual: 7,
    });
    expect(result.mismatches).toContainEqual({
      format: "REELS",
      expected: 4,
      actual: 5,
    });
    expect(
      result.mismatches.find((m) => m.format === "CARROSSEL"),
    ).toBeUndefined();
  });
});

describe("decideRetryAction (cenário 17 — erro/timeout da IA)", () => {
  const mismatch = reconcileQuantities(quotas, {
    posts: 7,
    carousels: 2,
    reels: 4,
    stories: 12,
  });

  it("decide retry na primeira tentativa malsucedida", () => {
    expect(decideRetryAction(mismatch, 1)).toBe("retry");
  });

  it("decide fail depois de esgotar o número de tentativas — nunca fica tentando pra sempre", () => {
    expect(decideRetryAction(mismatch, 2)).toBe("fail");
    expect(decideRetryAction(mismatch, 5)).toBe("fail");
  });
});

describe("buildCorrectiveMessage", () => {
  it("descreve em PT-BR cada formato divergente com pedido e retorno", () => {
    const result = reconcileQuantities(quotas, {
      posts: 7,
      carousels: 2,
      reels: 4,
      stories: 12,
    });
    const message = buildCorrectiveMessage(result.mismatches);

    expect(message).toContain("posts: pedido 8, você retornou 7");
    expect(message).toContain("EXATAMENTE");
  });
});
