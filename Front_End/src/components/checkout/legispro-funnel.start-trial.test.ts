// @vitest-environment jsdom
/**
 * Feature-074.6: StartTrial do teste grátis do LegisPro. Só com a concessão
 * confirmada pelo servidor (ref), só com aceite, só em produção, uma vez, sem
 * dado pessoal. O `fbq` é falso: nada sai para a Meta.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browserAllowed = vi.fn(() => true);
const liveConsent = vi.fn(() => true);

vi.mock("@backend/lib/tracking/metaEnvironment", () => ({
  isMetaBrowserTrackingAllowed: () => browserAllowed(),
}));
vi.mock("@backend/lib/tracking/cookieConsent", () => ({
  hasLiveMarketingConsent: () => liveConsent(),
}));

import {
  buildStartTrialParams,
  LEGISPRO_FUNNEL_PIXEL_ID,
  trackLegisproStartTrial,
} from "./legispro-funnel";

type TestWindow = Window & { __lfMetaLandingInit?: boolean };
const REF = "cmgrant0001abcd";
let fbq: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  browserAllowed.mockReturnValue(true);
  liveConsent.mockReturnValue(true);
  fbq = vi.fn();
  window.fbq = fbq as unknown as Window["fbq"];
  delete (window as TestWindow).__lfMetaLandingInit;
});

afterEach(() => {
  delete window.fbq;
});

const tracked = () => fbq.mock.calls.filter((c) => c[0] === "trackSingle");

describe("trackLegisproStartTrial", () => {
  it("uma vez por concessão, no dataset da landing, com event_id estável", () => {
    trackLegisproStartTrial(REF);
    trackLegisproStartTrial(REF);
    expect(tracked()).toEqual([
      [
        "trackSingle",
        LEGISPRO_FUNNEL_PIXEL_ID,
        "StartTrial",
        {
          content_ids: ["erp_juridico:trial"],
          content_type: "product",
          content_category: "erp_juridico",
        },
        { eventID: `start_trial:${REF}` },
      ],
    ]);
  });

  it("sem aceite de marketing ou fora de produção: nada", () => {
    liveConsent.mockReturnValue(false);
    trackLegisproStartTrial(REF);
    liveConsent.mockReturnValue(true);
    browserAllowed.mockReturnValue(false);
    trackLegisproStartTrial(REF);
    expect(tracked()).toEqual([]);
  });

  it("não leva e-mail, idade, OAB, nome nem referência inválida", () => {
    expect(buildStartTrialParams("pessoa@exemplo.test")).toBeNull();
    expect(buildStartTrialParams("x")).toBeNull();
    const built = buildStartTrialParams(REF)!;
    expect(JSON.stringify(built.params)).not.toMatch(
      /@|idade|age|oab|nome|name|email|birth/i,
    );
  });
});
