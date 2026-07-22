import { describe, it, expect } from "vitest";
import { canTransition } from "./status";

describe("canTransition — máquina de estados do contrato (§15)", () => {
  it("permite as transições esperadas do fluxo público", () => {
    expect(canTransition("DRAFT", "SENT")).toBe(true);
    expect(canTransition("SENT", "SIGNED")).toBe(true);
  });

  it("permite cancelar em qualquer estado não-terminal, inclusive já assinado", () => {
    expect(canTransition("DRAFT", "CANCELLED")).toBe(true);
    expect(canTransition("SENT", "CANCELLED")).toBe(true);
    expect(canTransition("SIGNED", "CANCELLED")).toBe(true);
  });

  it("bloqueia pular direto de DRAFT para SIGNED", () => {
    expect(canTransition("DRAFT", "SIGNED")).toBe(false);
  });

  it("nunca desfaz uma assinatura já registrada", () => {
    expect(canTransition("SIGNED", "SENT")).toBe(false);
    expect(canTransition("SIGNED", "DRAFT")).toBe(false);
  });

  it("estados terminais não permitem nenhuma transição", () => {
    expect(canTransition("CANCELLED", "DRAFT")).toBe(false);
    expect(canTransition("CANCELLED", "SENT")).toBe(false);
    expect(canTransition("CANCELLED", "SIGNED")).toBe(false);
  });

  it("não permite regressão de SENT para DRAFT", () => {
    expect(canTransition("SENT", "DRAFT")).toBe(false);
  });
});
