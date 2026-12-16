import { describe, expect, it } from "vitest";

import { officeDelay, TRIAL_DELAY_ALERT_MS } from "./trial-office";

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
