import { describe, it, expect } from "vitest";
import { getSpace } from "./config";

/**
 * Solar (showMeetings: true) recebe reuniões canceláveis como qualquer outro
 * Space (cancelMeeting é genérico — ver lib/reunioes/repository.ts) e sua
 * Task-âncora pode virar CANCELLED, um status fora do pipeline SOLAR_* deste
 * board. `inactiveStatuses` precisa reconhecer isso pra ela não continuar
 * contando como "ativa" em relatórios/dashboards — sem misturar com
 * `doneStatuses` (inativa ≠ concluída; a engenharia solar só considera
 * concluído o que passou pelo pipeline até SOLAR_DONE).
 */
describe("SPACES.solar — inactiveStatuses reconhece CANCELLED (Task-âncora de reunião cancelada)", () => {
  it("CANCELLED é considerado inativo", () => {
    expect(getSpace("solar").board.inactiveStatuses).toContain("CANCELLED");
  });

  it("SOLAR_DONE continua concluído (doneStatuses inalterado)", () => {
    expect(getSpace("solar").board.doneStatuses).toEqual(["SOLAR_DONE"]);
  });

  it("CANCELLED não passa a contar como concluído", () => {
    expect(getSpace("solar").board.doneStatuses).not.toContain("CANCELLED");
  });

  it("colunas do Kanban solar continuam as mesmas 8 (nenhuma coluna nova para CANCELLED)", () => {
    const statuses = getSpace("solar").board.columns.map((c) => c.status);
    expect(statuses).toEqual([
      "SOLAR_LEAD",
      "SOLAR_TECH_VISIT",
      "SOLAR_PROPOSAL",
      "SOLAR_NEGOTIATION",
      "SOLAR_CONTRACT",
      "SOLAR_PROJECT",
      "SOLAR_INSTALL",
      "SOLAR_DONE",
    ]);
    expect(statuses).not.toContain("CANCELLED");
  });
});
