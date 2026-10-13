import { afterEach, describe, expect, it, vi } from "vitest";
import {
  boltenProjectActionsEnabled,
  parseBoltenProjectActionsFlag,
  setBoltenProjectActionsEnabledForTest,
} from "./flag";

afterEach(() => {
  setBoltenProjectActionsEnabledForTest(undefined);
  vi.unstubAllEnvs();
});

describe("trava de implantação das ações Bolten", () => {
  it("só o literal 'true' liga — nenhum outro valor verdadeiro genérico", () => {
    expect(parseBoltenProjectActionsFlag("true")).toBe(true);
    expect(parseBoltenProjectActionsFlag(" TRUE ")).toBe(true);
    for (const value of ["1", "yes", "on", "sim", "false", "0", "", " "]) {
      expect(parseBoltenProjectActionsFlag(value)).toBe(false);
    }
    expect(parseBoltenProjectActionsFlag(undefined)).toBe(false);
    expect(parseBoltenProjectActionsFlag(null)).toBe(false);
  });

  it("sem a variável, fica DESLIGADA (o ciclo de vida segue como antes)", () => {
    vi.stubEnv("BOLTEN_PROJECT_ACTIONS_ENABLED", "");
    expect(boltenProjectActionsEnabled()).toBe(false);
  });

  it("lê o ambiente a cada chamada", () => {
    vi.stubEnv("BOLTEN_PROJECT_ACTIONS_ENABLED", "true");
    expect(boltenProjectActionsEnabled()).toBe(true);
    vi.stubEnv("BOLTEN_PROJECT_ACTIONS_ENABLED", "false");
    expect(boltenProjectActionsEnabled()).toBe(false);
  });

  it("o override de teste vence o ambiente e pode ser devolvido", () => {
    vi.stubEnv("BOLTEN_PROJECT_ACTIONS_ENABLED", "true");
    setBoltenProjectActionsEnabledForTest(false);
    expect(boltenProjectActionsEnabled()).toBe(false);
    setBoltenProjectActionsEnabledForTest(undefined);
    expect(boltenProjectActionsEnabled()).toBe(true);
  });
});
