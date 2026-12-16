import { describe, expect, it } from "vitest";

import {
  bridgeTrialEnd,
  officeDelay,
  TRIAL_DELAY_ALERT_MS,
} from "./trial-office";

describe("atraso do escritório do teste (Feature-074.3b)", () => {
  const start = new Date("2026-12-16T13:00:00.000Z");

  it("sem teste concedido não há atraso nem aviso", () => {
    expect(officeDelay(null, start)).toEqual({ delayMs: null, alert: false });
  });

  it("até 15 min não avisa; acima de 15 min avisa", () => {
    const at = (ms: number) => new Date(start.getTime() + ms);
    expect(officeDelay(start, at(TRIAL_DELAY_ALERT_MS))).toEqual({
      delayMs: TRIAL_DELAY_ALERT_MS,
      alert: false,
    });
    expect(officeDelay(start, at(TRIAL_DELAY_ALERT_MS + 1)).alert).toBe(true);
  });

  it("relógio adiantado (pronto antes do início) conta como zero", () => {
    expect(officeDelay(start, new Date(start.getTime() - 5000))).toEqual({
      delayMs: 0,
      alert: false,
    });
  });
});

describe("bridgeTrialEnd (Feature-074.3d)", () => {
  const end = new Date("2026-12-23T13:00:00.000Z");
  it("teste sem pagamento: fim em ISO", () => {
    expect(bridgeTrialEnd(end, false)).toBe("2026-12-23T13:00:00.000Z");
  });
  it("já pagou ou sem concessão: null", () => {
    expect(bridgeTrialEnd(end, true)).toBeNull();
    expect(bridgeTrialEnd(null, false)).toBeNull();
  });
});
