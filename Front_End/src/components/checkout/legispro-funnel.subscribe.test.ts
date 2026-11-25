// @vitest-environment jsdom
/**
 * Subscribe do checkout no navegador (Feature-061): pixel institucional, mesmo
 * `event_id` do servidor, só com aceite e só em produção. O `fbq` é falso:
 * nada sai para a Meta.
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

import { trackSaasSubscribe } from "./legispro-funnel";

type TestWindow = Window & {
  __lfMetaBooted?: boolean;
  __lfMetaSubscribeInit?: boolean;
};

const plan = { plano: "plus" as const, ciclo: "monthly" as const };
const paid = {
  id: "ch_1",
  status: "paid",
  amountCents: 18900,
  currency: "BRL",
};
let fbq: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  browserAllowed.mockReturnValue(true);
  liveConsent.mockReturnValue(true);
  fbq = vi.fn();
  window.fbq = fbq as unknown as Window["fbq"];
  (window as TestWindow).__lfMetaBooted = true;
  delete (window as TestWindow).__lfMetaSubscribeInit;
});

afterEach(() => {
  delete window.fbq;
  document.cookie = "lp_mkt_consent=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

const calls = (name: string) => fbq.mock.calls.filter((c) => c[0] === name);

describe("trackSaasSubscribe", () => {
  it("manda Subscribe ao pixel institucional com o event_id do servidor, uma vez", () => {
    trackSaasSubscribe(paid, plan);
    trackSaasSubscribe(paid, plan);
    expect(calls("trackSingle")).toEqual([
      [
        "trackSingle",
        "1558366032601563",
        "Subscribe",
        {
          value: 189,
          currency: "BRL",
          content_name: "plus",
          content_ids: ["erp_juridico:plus:monthly"],
          content_type: "product",
          content_category: "erp_juridico",
        },
        { eventID: "subscribe:ch_1" },
      ],
    ]);
    const all = JSON.stringify(fbq.mock.calls);
    expect(all).not.toContain("1484249093573500");
    expect(all).not.toContain("Purchase");
  });

  it("cobrança pendente não dispara", () => {
    trackSaasSubscribe({ ...paid, status: "pending" }, plan);
    expect(calls("trackSingle")).toEqual([]);
  });

  it("sem aceite de marketing não dispara nem trava a cobrança", () => {
    liveConsent.mockReturnValue(false);
    trackSaasSubscribe(paid, plan);
    expect(fbq).not.toHaveBeenCalled();
    liveConsent.mockReturnValue(true);
    trackSaasSubscribe(paid, plan);
    expect(calls("trackSingle")).toHaveLength(1);
  });

  it("fora do domínio de produção não dispara", () => {
    browserAllowed.mockReturnValue(false);
    trackSaasSubscribe(paid, plan);
    expect(fbq).not.toHaveBeenCalled();
  });

  it("aceite só da landing: inicia o pixel institucional antes de enviar", () => {
    liveConsent.mockReturnValue(false);
    document.cookie = "lp_mkt_consent=granted";
    (window as TestWindow).__lfMetaBooted = false;
    trackSaasSubscribe(paid, plan);
    expect(calls("init")).toEqual([["init", "1558366032601563"]]);
    const order = fbq.mock.calls.map((c) => c[0]);
    expect(order.indexOf("init")).toBeLessThan(order.indexOf("trackSingle"));
  });

  it("com o snippet do site já carregado, não inicia o pixel de novo", () => {
    trackSaasSubscribe(paid, plan);
    expect(calls("init")).toEqual([]);
  });
});
