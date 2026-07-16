import { describe, it, expect } from "vitest";
import { isValidCpf, isValidCnpj, isValidCpfCnpj } from "./documento";
import { maskCpfCnpj, maskCpf, maskCnpj } from "./masks";

describe("isValidCpf", () => {
  it("aceita CPF válido (com e sem máscara)", () => {
    expect(isValidCpf("123.456.789-09")).toBe(true);
    expect(isValidCpf("12345678909")).toBe(true);
  });
  it("rejeita DV errado, repetido e tamanho errado", () => {
    expect(isValidCpf("123.456.789-00")).toBe(false);
    expect(isValidCpf("00000000000")).toBe(false);
    expect(isValidCpf("123")).toBe(false);
  });
});

describe("isValidCnpj", () => {
  it("aceita CNPJ válido (com e sem máscara)", () => {
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("11222333000181")).toBe(true);
  });
  it("rejeita DV errado (o caso do 'G e M') e repetido", () => {
    expect(isValidCnpj("20031385000125")).toBe(false);
    expect(isValidCnpj("11111111111111")).toBe(false);
  });
});

describe("isValidCpfCnpj com tipo de pessoa", () => {
  it("PF exige CPF; PJ exige CNPJ", () => {
    expect(isValidCpfCnpj("12345678909", "PF")).toBe(true);
    expect(isValidCpfCnpj("11222333000181", "PF")).toBe(false);
    expect(isValidCpfCnpj("11222333000181", "PJ")).toBe(true);
    expect(isValidCpfCnpj("12345678909", "PJ")).toBe(false);
  });
  it("sem tipo aceita qualquer um válido", () => {
    expect(isValidCpfCnpj("12345678909")).toBe(true);
    expect(isValidCpfCnpj("11222333000181")).toBe(true);
    expect(isValidCpfCnpj("20031385000125")).toBe(false);
  });
});

describe("maskCpfCnpj type-aware", () => {
  it("força CPF quando PF, mesmo com muitos dígitos colados", () => {
    expect(maskCpfCnpj("12345678909999", "PF")).toBe("123.456.789-09");
  });
  it("força CNPJ quando PJ", () => {
    expect(maskCpfCnpj("11222333000181", "PJ")).toBe("11.222.333/0001-81");
  });
  it("sem tipo decide pelo tamanho", () => {
    expect(maskCpfCnpj("12345678909")).toBe("123.456.789-09");
    expect(maskCpfCnpj("11222333000181")).toBe("11.222.333/0001-81");
  });
  it("maskCpf/maskCnpj formatam parciais", () => {
    expect(maskCpf("1234")).toBe("123.4");
    expect(maskCnpj("112223")).toBe("11.222.3");
  });
});
