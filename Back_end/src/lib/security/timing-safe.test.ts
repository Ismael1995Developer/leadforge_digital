import { describe, expect, it } from "vitest";
import { secretMatches, timingSafeEqualUtf8 } from "./timing-safe";

describe("timingSafeEqualUtf8", () => {
  it("confere strings iguais", () => {
    expect(timingSafeEqualUtf8("segredo-ficticio", "segredo-ficticio")).toBe(
      true,
    );
  });

  it("recusa strings diferentes de mesmo tamanho", () => {
    expect(timingSafeEqualUtf8("segredo-ficticio", "segredo-ficticia")).toBe(
      false,
    );
  });

  it("recusa tamanhos diferentes sem lançar", () => {
    expect(timingSafeEqualUtf8("curto", "bem-mais-comprido")).toBe(false);
  });

  it("compara UTF-8 (acentos)", () => {
    expect(timingSafeEqualUtf8("ação", "ação")).toBe(true);
    expect(timingSafeEqualUtf8("ação", "acao")).toBe(false);
  });
});

describe("secretMatches", () => {
  it("aceita o segredo correto", () => {
    expect(secretMatches("segredo-ficticio", "segredo-ficticio")).toBe(true);
  });

  it("recusa ausente, nulo ou vazio", () => {
    expect(secretMatches(undefined, "segredo-ficticio")).toBe(false);
    expect(secretMatches(null, "segredo-ficticio")).toBe(false);
    expect(secretMatches("", "segredo-ficticio")).toBe(false);
  });

  it("recusa quando o esperado está vazio", () => {
    expect(secretMatches("", "")).toBe(false);
    expect(secretMatches("qualquer", "")).toBe(false);
  });

  it("recusa segredo errado", () => {
    expect(secretMatches("outro", "segredo-ficticio")).toBe(false);
  });
});
