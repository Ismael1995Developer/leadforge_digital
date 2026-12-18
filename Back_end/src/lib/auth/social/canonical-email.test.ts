import { describe, expect, it } from "vitest";

import { canonicalEmailForTrial } from "./canonical-email";

describe("canonicalEmailForTrial — Feature-076.1", () => {
  it.each([
    ["Pessoa@Exemplo.com.br", "pessoa@exemplo.com.br"],
    ["  pessoa@exemplo.com.br  ", "pessoa@exemplo.com.br"],
    ["pessoa+teste@exemplo.com.br", "pessoa@exemplo.com.br"],
    ["pes.soa@exemplo.com.br", "pes.soa@exemplo.com.br"],
    ["Pes.Soa+x@gmail.com", "pessoa@gmail.com"],
    ["p.e.s.s.o.a@googlemail.com", "pessoa@gmail.com"],
    ["pessoa@gmail.com.", "pessoa@gmail.com"],
  ])("%s → %s", (raw, expected) => {
    expect(canonicalEmailForTrial(raw)).toBe(expected);
  });

  it("aliases do mesmo Gmail colidem (o teste não se repete)", () => {
    const base = canonicalEmailForTrial("pessoa.exemplo@gmail.com");
    for (const alias of [
      "PessoaExemplo@gmail.com",
      "pessoa.exemplo+teste2@gmail.com",
      "pessoaexemplo@googlemail.com",
    ]) {
      expect(canonicalEmailForTrial(alias)).toBe(base);
    }
  });

  it.each([
    "",
    "sem-arroba",
    "@exemplo.com",
    "pessoa@",
    "pessoa@localhost",
    "+tag@exemplo.com",
    "com espaço@exemplo.com",
    ".@gmail.com",
  ])("recusa %j", (raw) => {
    expect(canonicalEmailForTrial(raw)).toBeNull();
  });

  it("recusa valor que não é texto", () => {
    expect(canonicalEmailForTrial(undefined)).toBeNull();
    expect(canonicalEmailForTrial(42)).toBeNull();
  });
});
