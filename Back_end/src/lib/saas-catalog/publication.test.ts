import { describe, expect, it } from "vitest";
import { FLOW_OFFER_DRAFT_V1 } from "./draft-catalog";
import {
  assertPromotionWindow,
  assertPublishableOffer,
  parseOfferSnapshot,
  PROMOTION_DAY_MS,
  SaasCatalogError,
} from "./publication";

const free = {
  key: "flow.crm",
  features: ["deal"],
  write: true,
  limits: { openDeals: 10 },
};

const snapshot = {
  packages: {
    free: [free],
    plus: [{ ...free, limits: { openDeals: 100 } }],
    premium: [{ ...free, limits: { openDeals: 1000 } }],
  },
  promotion: {
    durationDays: 90,
    modules: [
      free,
      {
        key: "flow.marketing",
        features: ["campaign"],
        write: true,
        limits: { campaigns: 1 },
      },
    ],
  },
};

describe("publicação comercial", () => {
  it("recusa o rascunho enquanto os limites não estão aprovados", () => {
    expect(() =>
      assertPublishableOffer({
        limitsApproved: FLOW_OFFER_DRAFT_V1.limitsApproved,
        snapshot: FLOW_OFFER_DRAFT_V1,
      }),
    ).toThrow(SaasCatalogError);
    try {
      assertPublishableOffer({
        limitsApproved: false,
        snapshot,
      });
    } catch (error) {
      expect(error).toMatchObject({ code: "LIMITS_NOT_APPROVED" });
    }
  });

  it("exige Free permanente e uma janela igual à duração congelada", () => {
    expect(() =>
      assertPublishableOffer({
        limitsApproved: true,
        snapshot: { ...snapshot, packages: { ...snapshot.packages, free: [] } },
      }),
    ).toThrow(SaasCatalogError);

    const parsed = parseOfferSnapshot(snapshot);
    const startsAt = new Date("2032-01-01T00:00:00.000Z");
    assertPromotionWindow(
      startsAt,
      new Date(startsAt.getTime() + 90 * PROMOTION_DAY_MS),
      parsed.promotion?.durationDays ?? 0,
    );
    expect(() =>
      assertPromotionWindow(
        startsAt,
        new Date(startsAt.getTime() + 89 * PROMOTION_DAY_MS),
        90,
      ),
    ).toThrow(SaasCatalogError);
  });
});
