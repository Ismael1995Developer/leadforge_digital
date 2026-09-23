import { describe, expect, it } from "vitest";
import { parseRange } from "./validation";

describe("parseRange", () => {
  it("fecha a janela padrão no fim do dia UTC", () => {
    const range = parseRange(
      new URLSearchParams(),
      new Date("2026-09-23T12:34:56.789Z"),
    );
    expect("error" in range).toBe(false);
    if ("error" in range) return;
    expect(range.from.toISOString()).toBe("2026-08-25T00:00:00.000Z");
    expect(range.to.toISOString()).toBe("2026-09-23T23:59:59.999Z");
  });

  it("mantém as bordas inclusivas no período explícito", () => {
    const range = parseRange(
      new URLSearchParams("de=2026-09-01&ate=2026-09-23"),
    );
    expect("error" in range).toBe(false);
    if ("error" in range) return;
    expect(range.from.toISOString()).toBe("2026-09-01T00:00:00.000Z");
    expect(range.to.toISOString()).toBe("2026-09-23T23:59:59.999Z");
  });
});
