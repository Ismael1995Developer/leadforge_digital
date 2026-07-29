import { describe, expect, it } from "vitest";
import { detectPlanConflict } from "./conflict-detection";
import type { EditorialPlanDTO } from "./types";

function makePlan(overrides: Partial<EditorialPlanDTO> = {}): EditorialPlanDTO {
  return {
    id: "plan-1",
    clientId: "client-1",
    year: 2026,
    month: 5,
    version: 1,
    status: "ATUAL",
    generationMode: "AI",
    quotas: {
      posts: 8,
      carousels: 2,
      reels: 4,
      stories: 12,
      storiesMode: "individual",
      source: "manual",
    },
    strategicSummary: null,
    contractedServiceId: null,
    createdAt: "2026-04-20T10:00:00.000Z",
    updatedAt: "2026-04-20T10:00:00.000Z",
    items: [],
    ...overrides,
  };
}

describe("detectPlanConflict (cenário 9 — conflito com plano existente)", () => {
  it("null quando não existe plano ATUAL pro cliente+período", () => {
    expect(detectPlanConflict(null, 2026, 5)).toBeNull();
  });

  it("null quando o plano existente é de outro ano/mês (sem conflito real)", () => {
    const plan = makePlan({ year: 2026, month: 4 });
    expect(detectPlanConflict(plan, 2026, 5)).toBeNull();
  });

  it("devolve as informações do conflito quando há plano ATUAL pro mesmo período", () => {
    const plan = makePlan({
      items: [
        { id: "i1" } as EditorialPlanDTO["items"][number],
        { id: "i2" } as EditorialPlanDTO["items"][number],
      ],
    });

    const conflict = detectPlanConflict(plan, 2026, 5);

    expect(conflict).toEqual({
      existingPlanId: "plan-1",
      existingVersion: 1,
      itemCount: 2,
      updatedAt: "2026-04-20T10:00:00.000Z",
    });
  });

  it("detecta conflito igualmente para um plano MANUAL_RULES — a checagem é agnóstica ao modo de geração", () => {
    const plan = makePlan({ generationMode: "MANUAL_RULES" });
    expect(detectPlanConflict(plan, 2026, 5)).not.toBeNull();
  });
});
