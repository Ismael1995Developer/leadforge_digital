/**
 * Testes puros do relatório de Reuniões — sem Postgres.
 */
import { describe, it, expect } from "vitest";
import { participantesFrom } from "./calc";

describe("participantesFrom", () => {
  it("extrai o valor da pergunta 'participantes' das respostas do template", () => {
    const answers = [
      { id: "objetivo", label: "Objetivo", value: "Alinhar sprint" },
      { id: "participantes", label: "Participantes", value: "Ismael, Maria" },
    ];
    expect(participantesFrom(answers)).toBe("Ismael, Maria");
  });

  it("resposta em branco vira null (nunca string vazia)", () => {
    const answers = [
      { id: "participantes", label: "Participantes", value: "   " },
    ];
    expect(participantesFrom(answers)).toBeNull();
  });

  it("template sem a pergunta 'participantes' → null", () => {
    const answers = [{ id: "objetivo", label: "Objetivo", value: "Retrô" }];
    expect(participantesFrom(answers)).toBeNull();
  });

  it("answers ausente/malformado (não-array) → null, nunca lança", () => {
    expect(participantesFrom(null)).toBeNull();
    expect(participantesFrom(undefined)).toBeNull();
    expect(participantesFrom("texto")).toBeNull();
  });
});
