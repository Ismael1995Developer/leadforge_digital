import { describe, expect, it } from "vitest";

import { formatTrialEnd } from "./trial-copy";

describe("fim do teste em horário de Brasília (Feature-074.3)", () => {
  it("caso de referência: 13:00 UTC de 23/12/2026 é 10:00 em São Paulo", () => {
    expect(formatTrialEnd("2026-12-23T13:00:00.000Z")).toBe(
      "23/12/2026 às 10:00",
    );
  });

  it("virada do dia: 02:30 UTC ainda é o dia anterior em São Paulo", () => {
    expect(formatTrialEnd("2026-12-24T02:30:00.000Z")).toBe(
      "23/12/2026 às 23:30",
    );
  });

  it("ausente ou inválido não vira data", () => {
    expect(formatTrialEnd(null)).toBeNull();
    expect(formatTrialEnd("ontem")).toBeNull();
  });
});
