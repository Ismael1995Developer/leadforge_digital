import { describe, expect, it } from "vitest";
import { resolveTimerExecutor } from "./executor";

describe("resolveTimerExecutor", () => {
  it("chave de agente grava AI ao pedir HUMAN/omitir; SYSTEM/MONITORING é recusado", () => {
    expect(resolveTimerExecutor("api-key", "HUMAN")).toBe("AI");
    expect(resolveTimerExecutor("api-key", undefined)).toBe("AI");
    expect(() => resolveTimerExecutor("api-key", "MONITORING")).toThrow();
    expect(() => resolveTimerExecutor("api-key", "SYSTEM")).toThrow();
  });

  it("sessão de login mantém o pedido e assume HUMAN quando omitido", () => {
    expect(resolveTimerExecutor("session", undefined)).toBe("HUMAN");
    expect(resolveTimerExecutor("session", "AI")).toBe("AI");
    expect(resolveTimerExecutor(undefined, undefined)).toBe("HUMAN");
  });
});
