import { afterEach, describe, expect, it, vi } from "vitest";

const logWarn = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@backend/lib/observability/logger", () => ({ logWarn }));

import {
  frameworkGoverns,
  legacyQueueModeOf,
  parseLegacyQueueMode,
  setLegacyQueueModeForTest,
} from "./legacy-queue";
import { BOLTEN_PROVIDER_DEFINITION } from "./registry";
import type { ProviderDefinition } from "./types";

const BOLTEN = BOLTEN_PROVIDER_DEFINITION;
const NATIVE: Pick<ProviderDefinition, "key" | "legacyQueue"> = {
  key: "GOOGLE_ADS",
};

afterEach(() => {
  setLegacyQueueModeForTest("BOLTEN", undefined);
  vi.unstubAllEnvs();
  logWarn.mockClear();
});

describe("BOLTEN_QUEUE", () => {
  it("padrão legacy; aceita legacy|shadow|framework sem diferenciar maiúsculas", () => {
    expect(parseLegacyQueueMode(undefined)).toEqual({
      mode: "legacy",
      invalid: false,
    });
    expect(parseLegacyQueueMode("")).toEqual({
      mode: "legacy",
      invalid: false,
    });
    expect(parseLegacyQueueMode(" Shadow ")).toEqual({
      mode: "shadow",
      invalid: false,
    });
    expect(parseLegacyQueueMode("FRAMEWORK")).toEqual({
      mode: "framework",
      invalid: false,
    });
  });

  it("valor inválido vira legacy, com aviso (uma vez)", () => {
    for (const raw of ["true", "1", "on", "framwork"]) {
      expect(parseLegacyQueueMode(raw)).toEqual({
        mode: "legacy",
        invalid: true,
      });
    }
    vi.stubEnv("BOLTEN_QUEUE", "framwork");
    expect(legacyQueueModeOf(BOLTEN, new Set(["BOLTEN"]))).toBe("legacy");
    expect(legacyQueueModeOf(BOLTEN, new Set(["BOLTEN"]))).toBe("legacy");
    expect(logWarn).toHaveBeenCalledTimes(1);
  });

  it("framework só vale com BOLTEN em PROVIDER_OPERATIONS_ENABLED", () => {
    vi.stubEnv("BOLTEN_QUEUE", "framework");
    expect(legacyQueueModeOf(BOLTEN, new Set())).toBe("legacy");
    expect(legacyQueueModeOf(BOLTEN, new Set(["GOOGLE_ADS"]))).toBe("legacy");
    expect(legacyQueueModeOf(BOLTEN, new Set(["BOLTEN"]))).toBe("framework");
    expect(frameworkGoverns(BOLTEN, new Set(["BOLTEN"]))).toBe(true);
  });

  it("shadow não depende da trava; provider sem fila própria é sempre framework", () => {
    setLegacyQueueModeForTest("BOLTEN", "shadow");
    expect(legacyQueueModeOf(BOLTEN, new Set())).toBe("shadow");
    expect(frameworkGoverns(BOLTEN, new Set(["BOLTEN"]))).toBe(false);
    expect(legacyQueueModeOf(NATIVE, new Set())).toBe("framework");
  });
});
