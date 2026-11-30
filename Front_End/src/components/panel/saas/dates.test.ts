import { describe, expect, it } from "vitest";
import { formatSaoPaulo, fromSaoPauloInput, toSaoPauloInput } from "./dates";

describe("horário de Brasília (Feature-064)", () => {
  it("datetime-local de Brasília vira UTC (−3h), atravessando a meia-noite", () => {
    expect(fromSaoPauloInput("2026-12-01T22:00")).toBe(
      "2026-12-02T01:00:00.000Z",
    );
  });

  it("volta do UTC para o relógio de Brasília", () => {
    expect(toSaoPauloInput("2026-12-02T01:00:00.000Z")).toBe(
      "2026-12-01T22:00",
    );
    expect(formatSaoPaulo("2026-12-02T01:00:00.000Z")).toBe("01/12/2026 22:00");
  });

  it("ida e volta preservam o valor", () => {
    for (const local of ["2026-01-15T08:30", "2026-07-31T23:59"]) {
      expect(toSaoPauloInput(fromSaoPauloInput(local))).toBe(local);
    }
  });

  it("valor vazio ou fora do formato", () => {
    expect(fromSaoPauloInput("")).toBeNull();
    expect(fromSaoPauloInput("01/12/2026 22:00")).toBeNull();
    expect(toSaoPauloInput(null)).toBe("");
    expect(formatSaoPaulo("x")).toBe("—");
  });
});
