// @vitest-environment jsdom
/**
 * InitiateCheckout no dataset da landing. O `fbq` é falso: nada sai para a Meta.
 * O cookie `lp_meta_attr` é o mesmo que a landing do LegisPro grava em
 * `.leadforgedigital.com.br`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const liveConsent = vi.fn(() => true);

vi.mock("@backend/lib/tracking/cookieConsent", () => ({
  hasLiveMarketingConsent: () => liveConsent(),
}));

import {
  ATTRIBUTION_COOKIE,
  LEGISPRO_FUNNEL_PIXEL_ID,
  trackLegisproInitiateCheckout,
} from "./legispro-funnel";

type TestWindow = Window & { __lfMetaLandingInit?: boolean };

const plan = { plano: "plus" as const, ciclo: "monthly" as const };
let fbq: ReturnType<typeof vi.fn>;

beforeEach(() => {
  sessionStorage.clear();
  liveConsent.mockReturnValue(true);
  fbq = vi.fn();
  window.fbq = fbq as unknown as Window["fbq"];
  delete (window as TestWindow).__lfMetaLandingInit;
});

afterEach(() => {
  delete window.fbq;
  document.cookie = "lp_mkt_consent=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  document.cookie = `${ATTRIBUTION_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  document.cookie = "_fbp=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  document.cookie = "_fbc=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

const calls = (name: string) => fbq.mock.calls.filter((c) => c[0] === name);

describe("trackLegisproInitiateCheckout", () => {
  it("inicia o pixel da landing uma vez por página, antes do trackSingle", () => {
    expect(ATTRIBUTION_COOKIE).toBe("lp_meta_attr");
    expect(LEGISPRO_FUNNEL_PIXEL_ID).toBe("1484249093573500");
    trackLegisproInitiateCheckout(plan);
    trackLegisproInitiateCheckout(plan);
    trackLegisproInitiateCheckout({ plano: "premium", ciclo: "yearly" });

    expect(calls("init")).toEqual([["init", "1484249093573500"]]);
    const order = fbq.mock.calls.map((c) => c[0]);
    expect(order.indexOf("init")).toBeLessThan(order.indexOf("trackSingle"));
    expect(calls("track")).toEqual([]);
    expect(calls("trackSingle")).toEqual([
      [
        "trackSingle",
        "1484249093573500",
        "InitiateCheckout",
        expect.objectContaining({
          content_ids: ["erp_juridico:plus:monthly"],
          content_name: "plus",
          content_type: "product",
          content_category: "monthly",
        }),
        { eventID: expect.any(String) },
      ],
      [
        "trackSingle",
        "1484249093573500",
        "InitiateCheckout",
        expect.objectContaining({
          content_ids: ["erp_juridico:premium:yearly"],
        }),
        { eventID: expect.any(String) },
      ],
    ]);
    expect(JSON.stringify(fbq.mock.calls)).not.toContain("1558366032601563");
    expect(JSON.stringify(fbq.mock.calls)).not.toContain("Purchase");
  });

  it("aceite só da landing lê o cookie de atribuição compartilhado", () => {
    liveConsent.mockReturnValue(false);
    document.cookie = "lp_mkt_consent=granted";
    const raw = encodeURIComponent(
      JSON.stringify({
        utm_source: "meta",
        utm_campaign: "legispro",
        fbp: "fb.1.1710000000000.AbCdEf123",
        fbc: "fb.1.1710000000000.ClickId1",
      }),
    );
    document.cookie = `${ATTRIBUTION_COOKIE}=${raw}`;

    trackLegisproInitiateCheckout(plan);

    expect(calls("init")).toEqual([["init", "1484249093573500"]]);
    expect(calls("trackSingle")[0]?.[3]).toMatchObject({
      utm_source: "meta",
      utm_campaign: "legispro",
      content_ids: ["erp_juridico:plus:monthly"],
    });
    expect(calls("trackSingle")[0]?.[3]).not.toHaveProperty("value");
    expect(document.cookie).toContain("_fbp=fb.1.1710000000000.AbCdEf123");
    expect(document.cookie).toContain("_fbc=fb.1.1710000000000.ClickId1");
  });

  it("sem aceite não inicia o pixel nem dispara", () => {
    liveConsent.mockReturnValue(false);
    trackLegisproInitiateCheckout(plan);
    expect(fbq).not.toHaveBeenCalled();
    expect((window as TestWindow).__lfMetaLandingInit).toBeUndefined();
  });
});
