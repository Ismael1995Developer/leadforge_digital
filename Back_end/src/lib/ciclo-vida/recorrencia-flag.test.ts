import { afterEach, describe, expect, it } from "vitest";
import {
  lifecycleRecurrenceEnabled,
  parseLifecycleRecurrenceFlag,
  setLifecycleRecurrenceEnabledForTest,
} from "./recorrencia-flag";

afterEach(() => setLifecycleRecurrenceEnabledForTest(undefined));

describe("CUSTOMER_LIFECYCLE_RECURRENCE_ENABLED", () => {
  it("parser estrito: só 'true' liga", () => {
    expect(parseLifecycleRecurrenceFlag("true")).toBe(true);
    expect(parseLifecycleRecurrenceFlag(" TRUE ")).toBe(true);
    for (const raw of [undefined, null, "", "false", "1", "yes", "on", "tru"]) {
      expect(parseLifecycleRecurrenceFlag(raw)).toBe(false);
    }
  });

  it("default de ambiente é desligado", () => {
    const previous = process.env.CUSTOMER_LIFECYCLE_RECURRENCE_ENABLED;
    delete process.env.CUSTOMER_LIFECYCLE_RECURRENCE_ENABLED;
    try {
      expect(lifecycleRecurrenceEnabled()).toBe(false);
    } finally {
      if (previous !== undefined) {
        process.env.CUSTOMER_LIFECYCLE_RECURRENCE_ENABLED = previous;
      }
    }
  });

  it("override de teste vence o ambiente", () => {
    setLifecycleRecurrenceEnabledForTest(true);
    expect(lifecycleRecurrenceEnabled()).toBe(true);
  });
});
