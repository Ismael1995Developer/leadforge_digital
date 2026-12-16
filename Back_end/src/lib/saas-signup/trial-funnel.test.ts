import { describe, expect, it } from "vitest";
import { trialFunnelCounts } from "./trial-funnel";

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
