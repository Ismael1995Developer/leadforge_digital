import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  hashBrPhoneCandidatesForCapi,
  hashEmailForCapi,
  hashExternalIdForCapi,
  hashNameForCapi,
  hashNamePartForCapi,
  normalizeBrPhoneCandidates,
  normalizeEmailForCapi,
  sha256Hex,
  splitNameForCapi,
} from "./metaCapiHash";

describe("sha256Hex", () => {
  it("bate com um SHA-256 hex computado independentemente", () => {
    const expected = createHash("sha256")
      .update("valor-teste", "utf8")
      .digest("hex");
    expect(sha256Hex("valor-teste")).toBe(expected);
  });

  it("devolve 64 caracteres hex minúsculos", () => {
    expect(sha256Hex("qualquer coisa")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("normalizeEmailForCapi / hashEmailForCapi", () => {
  it("normaliza trim + minúsculo", () => {
    expect(normalizeEmailForCapi("  Foo@Bar.COM  ")).toBe("foo@bar.com");
  });

  it("rejeita valores vazios/ausentes", () => {
    expect(normalizeEmailForCapi("")).toBeNull();
    expect(normalizeEmailForCapi(null)).toBeNull();
    expect(normalizeEmailForCapi(undefined)).toBeNull();
  });

  it("rejeita string sem @", () => {
    expect(normalizeEmailForCapi("nao-e-email")).toBeNull();
  });

  it("hashEmailForCapi devolve o hash do valor normalizado", () => {
    expect(hashEmailForCapi("Foo@Bar.com")).toBe(sha256Hex("foo@bar.com"));
  });

  it("hashEmailForCapi devolve null quando não há e-mail", () => {
    expect(hashEmailForCapi(undefined)).toBeNull();
  });
});

describe("normalizeBrPhoneCandidates", () => {
  it("celular com 9º dígito, sem DDI, gera as duas variantes", () => {
    const candidates = normalizeBrPhoneCandidates("(51) 99999-9999");
    expect(candidates).toContain("5551999999999");
    expect(candidates).toContain("555199999999");
    expect(candidates).toHaveLength(2);
  });

  it("fixo (10 dígitos), sem DDI, gera as duas variantes", () => {
    const candidates = normalizeBrPhoneCandidates("(51) 3222-3344");
    expect(candidates).toContain("555132223344");
    expect(candidates).toContain("5551932223344");
    expect(candidates).toHaveLength(2);
  });

  it("já vem com DDI 55 + celular (13 dígitos) — mesmo resultado do caso sem DDI", () => {
    const withDdi = normalizeBrPhoneCandidates("+55 51 99999-9999");
    const withoutDdi = normalizeBrPhoneCandidates("(51) 99999-9999");
    expect(new Set(withDdi)).toEqual(new Set(withoutDdi));
  });

  it("DDD 55 (Santa Maria/RS) sem DDI não é confundido com prefixo de país", () => {
    const candidates = normalizeBrPhoneCandidates("(55) 99999-9999");
    expect(candidates).toContain("5555999999999");
    expect(candidates).toContain("555599999999");
    expect(candidates).toHaveLength(2);
  });

  it("número curto demais ou vazio devolve lista vazia", () => {
    expect(normalizeBrPhoneCandidates("123")).toEqual([]);
    expect(normalizeBrPhoneCandidates("")).toEqual([]);
    expect(normalizeBrPhoneCandidates(null)).toEqual([]);
    expect(normalizeBrPhoneCandidates(undefined)).toEqual([]);
  });

  it("nunca devolve candidatos duplicados", () => {
    const candidates = normalizeBrPhoneCandidates("(51) 99999-9999");
    expect(new Set(candidates).size).toBe(candidates.length);
  });
});

describe("hashBrPhoneCandidatesForCapi", () => {
  it("devolve os hashes dos candidatos normalizados", () => {
    const hashes = hashBrPhoneCandidatesForCapi("(51) 99999-9999");
    expect(hashes).toContain(sha256Hex("5551999999999"));
    expect(hashes).toContain(sha256Hex("555199999999"));
  });

  it("devolve lista vazia quando não há telefone", () => {
    expect(hashBrPhoneCandidatesForCapi(undefined)).toEqual([]);
  });
});

describe("splitNameForCapi", () => {
  it("remove acento e separa primeiro/último nome", () => {
    expect(splitNameForCapi("José da Silva")).toEqual({
      fn: "jose",
      ln: "silva",
    });
  });

  it("nome de uma palavra só não tem sobrenome", () => {
    expect(splitNameForCapi("Maria")).toEqual({ fn: "maria", ln: null });
  });

  it("vazio/ausente devolve os dois campos null", () => {
    expect(splitNameForCapi("")).toEqual({ fn: null, ln: null });
    expect(splitNameForCapi(undefined)).toEqual({ fn: null, ln: null });
  });

  it("ignora espaços múltiplos entre palavras", () => {
    expect(splitNameForCapi("Ana   Paula   Souza")).toEqual({
      fn: "ana",
      ln: "souza",
    });
  });
});

describe("hashNameForCapi", () => {
  it("normaliza e aplica SHA-256 em primeiro e último nome", () => {
    expect(hashNameForCapi("José da Silva")).toEqual({
      fn: sha256Hex("jose"),
      ln: sha256Hex("silva"),
    });
    expect(hashNamePartForCapi("  MARÍA ")).toBe(sha256Hex("maria"));
  });

  it("omite partes ausentes", () => {
    expect(hashNameForCapi(undefined)).toEqual({ fn: null, ln: null });
  });
});

describe("hashExternalIdForCapi", () => {
  it("é determinístico e prioriza o e-mail normalizado", () => {
    const expected = sha256Hex("email:foo@bar.com");
    expect(hashExternalIdForCapi({ email: " Foo@Bar.com " })).toBe(expected);
    expect(
      hashExternalIdForCapi({
        email: "foo@bar.com",
        phone: "(51) 99999-9999",
      }),
    ).toBe(expected);
  });

  it("usa telefone normalizado quando não há e-mail e omite sem dado", () => {
    expect(hashExternalIdForCapi({ phone: "(51) 99999-9999" })).toBe(
      sha256Hex("phone:5551999999999"),
    );
    expect(hashExternalIdForCapi({})).toBeNull();
  });
});
