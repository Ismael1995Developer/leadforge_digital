/**
 * Testes puros do relatório de Tarefas — sem Postgres (a parte com I/O é
 * coberta pela integração do próprio módulo de Tarefas que este relatório
 * reaproveita).
 */
import { describe, it, expect } from "vitest";
import { summarizeTaskStatuses } from "./calc";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";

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

// Regressão (auditoria de KPIs MyFamily): `summarizeTaskStatuses` é a mesma
// função reaproveitada por `dashboard/kpis.ts` (getTaskKpis) pra QUALQUER
// espaço com board de Task — não só MyFamily. Estes casos usam o board REAL
// (`getSpace(...).board`) de Marketing e Particular pra provar que a fórmula
// compartilhada generaliza, sem precisar de Postgres (Solar usa `Project`/
// `getProjectKpis`, uma função separada que não foi tocada nesta auditoria —
// só recebe o mesmo `today` corrigido, já coberto em classify-hours.test.ts).
describe("summarizeTaskStatuses — regressão com o board real de outros espaços", () => {
  it.each(["marketing", "particular"] as const)(
    "%s: done/cancelled/inProgress batem com o board real do espaço (getSpace)",
    (spaceId: SpaceId) => {
      const space = getSpace(spaceId);
      const activeStatus = space.board.columns.find(
        (c) => !space.board.doneStatuses.includes(c.status),
      )!.status;

      const result = summarizeTaskStatuses(
        [
          { status: space.board.doneStatuses[0], _count: { _all: 3 } },
          { status: "CANCELLED", _count: { _all: 1 } },
          { status: activeStatus, _count: { _all: 2 } },
        ],
        space.board.doneStatuses,
        6,
      );

      expect(result).toEqual({ done: 3, cancelled: 1, inProgress: 2 });
    },
  );
});
