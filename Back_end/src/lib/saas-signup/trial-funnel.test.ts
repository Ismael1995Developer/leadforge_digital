import { describe, expect, it } from "vitest";
import {
  trialFunnelCounts,
  trialFunnelCountsByOrigin,
  trialFunnelOrigin,
} from "./trial-funnel";

const p = (over: Partial<Parameters<typeof trialFunnelCounts>[0][number]>) => ({
  internal: false,
  emailConfirmed: false,
  granted: false,
  officeReady: false,
  ...over,
});

describe("trialFunnelCounts (Feature-074.6)", () => {
  it("conta cada pessoa uma vez por etapa, em sequência", () => {
    expect(
      trialFunnelCounts([
        p({}),
        p({ emailConfirmed: true }),
        p({ emailConfirmed: true, granted: true }),
        p({ emailConfirmed: true, granted: true, officeReady: true }),
      ]),
    ).toEqual({
      signup_submitted: 4,
      email_confirmed: 3,
      trial_granted: 2,
      office_ready: 1,
    });
  });

  it("conta interna (admin/Master) fica de fora", () => {
    expect(
      trialFunnelCounts([
        p({ internal: true, emailConfirmed: true, granted: true }),
      ]).signup_submitted,
    ).toBe(0);
  });

  it("etapa posterior sem a anterior não conta", () => {
    expect(trialFunnelCounts([p({ granted: true })]).trial_granted).toBe(0);
  });
});

describe("funil por origem do cadastro (Feature-076.7)", () => {
  it("separa senha, Google e Microsoft; sem origem conta como desconhecida", () => {
    const by = trialFunnelCountsByOrigin([
      p({ origin: "password", emailConfirmed: true }),
      p({ origin: "google", emailConfirmed: true, granted: true }),
      p({ origin: "google" }),
      p({}),
      p({ origin: "microsoft", internal: true }),
    ]);
    expect(by.password.signup_submitted).toBe(1);
    expect(by.google).toEqual({
      signup_submitted: 2,
      email_confirmed: 1,
      trial_granted: 1,
      office_ready: 0,
    });
    expect(by.microsoft.signup_submitted).toBe(0);
    expect(by.unknown.signup_submitted).toBe(1);
  });

  it("valor do banco fora da lista vira desconhecido", () => {
    expect(trialFunnelOrigin("google")).toBe("google");
    expect(trialFunnelOrigin("password")).toBe("password");
    expect(trialFunnelOrigin(null)).toBe("unknown");
    expect(trialFunnelOrigin("facebook")).toBe("unknown");
  });
});
