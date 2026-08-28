/**
 * Testes puros do relatório de Planejamentos — sem Postgres.
 */
import { describe, it, expect } from "vitest";
import {
  planDurationDays,
  planProgressPercent,
  planPendingCount,
} from "./calc";

describe("planDurationDays", () => {
  it("mesmo dia (início = término) conta como 1 dia", () => {
    const d = new Date("2026-06-01T00:00:00.000Z");
    expect(planDurationDays(d, d)).toBe(1);
  });

  it("7 dias corridos (ex.: atalho de 1 semana)", () => {
    expect(
      planDurationDays(
        new Date("2026-06-01T00:00:00.000Z"),
        new Date("2026-06-07T00:00:00.000Z"),
      ),
    ).toBe(7);
  });
});

describe("planProgressPercent", () => {
  it("sem tarefas → null, nunca divide por zero", () => {
    expect(planProgressPercent(0, 0)).toBeNull();
  });

  it("metade concluída → 50%", () => {
    expect(planProgressPercent(2, 4)).toBe(50);
  });

  it("tudo concluído → 100%", () => {
    expect(planProgressPercent(4, 4)).toBe(100);
  });
});

describe("planPendingCount", () => {
  it("total menos concluídas e canceladas", () => {
    expect(planPendingCount(10, 4, 1)).toBe(5);
  });

  it("nunca fica negativo mesmo com contadores inconsistentes", () => {
    expect(planPendingCount(3, 2, 2)).toBe(0);
  });
});
