/**
 * Testes puros do relatório de Tarefas — sem Postgres (a parte com I/O é
 * coberta pela integração do próprio módulo de Tarefas que este relatório
 * reaproveita).
 */
import { describe, it, expect } from "vitest";
import { summarizeTaskStatuses, computeAdherencePercent } from "./calc";

describe("summarizeTaskStatuses", () => {
  it("soma concluídas pelos status 'done' do espaço, cancelada à parte, em andamento é o resto", () => {
    const result = summarizeTaskStatuses(
      [
        { status: "TODO", _count: { _all: 3 } },
        { status: "IN_PROGRESS", _count: { _all: 2 } },
        { status: "DONE", _count: { _all: 5 } },
        { status: "CANCELLED", _count: { _all: 1 } },
      ],
      ["DONE"],
      11,
    );
    expect(result).toEqual({ done: 5, cancelled: 1, inProgress: 5 });
  });

  it("conjunto vazio devolve tudo zerado", () => {
    expect(summarizeTaskStatuses([], ["DONE"], 0)).toEqual({
      done: 0,
      cancelled: 0,
      inProgress: 0,
    });
  });

  it("sem tarefa cancelada, 'cancelled' fica 0 (não undefined)", () => {
    const result = summarizeTaskStatuses(
      [{ status: "DONE", _count: { _all: 4 } }],
      ["DONE"],
      4,
    );
    expect(result.cancelled).toBe(0);
    expect(result.inProgress).toBe(0);
  });
});

describe("computeAdherencePercent", () => {
  it("executado igual ao estimado → 100%", () => {
    expect(computeAdherencePercent(3600, 3600)).toBe(100);
  });

  it("sem estimativas (0) → null, nunca divide por zero", () => {
    expect(computeAdherencePercent(0, 500)).toBeNull();
  });

  it("executado acima do estimado → percentual > 100, arredondado", () => {
    expect(computeAdherencePercent(1000, 1250)).toBe(125);
  });
});
