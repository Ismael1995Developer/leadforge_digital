import { describe, it, expect } from "vitest";
import { normalizedIdentification, parsePhone } from "./mercadopago";

describe("normalizedIdentification", () => {
  it("aceita CPF válido e limpa a máscara", () => {
    expect(normalizedIdentification("CPF", "123.456.789-09")).toEqual({
      type: "CPF",
      number: "12345678909",
    });
  });

  it("aceita CNPJ válido", () => {
    expect(normalizedIdentification("CNPJ", "11.222.333/0001-81")).toEqual({
      type: "CNPJ",
      number: "11222333000181",
    });
  });

  it("rejeita CNPJ com dígito verificador inválido (o bug do Pix da cobrança)", () => {
    // Este CNPJ tem DV errado — em produção fazia a Orders API do MP recusar
    // com `processing_error`. Agora é omitido em vez de quebrar o Pix.
    expect(normalizedIdentification("CNPJ", "20031385000125")).toBeNull();
  });

  it("rejeita CPF inválido (repetido) e incompleto", () => {
    expect(normalizedIdentification("CPF", "00000000000")).toBeNull();
    expect(normalizedIdentification("CPF", "123")).toBeNull();
  });

  it("deriva o tipo pelo tamanho: CPF válido rotulado como CNPJ ainda vai correto", () => {
    expect(normalizedIdentification("CNPJ", "123.456.789-09")).toEqual({
      type: "CPF",
      number: "12345678909",
    });
  });

  it("ignora o tipo declarado — vale só o número (tipo vem do tamanho)", () => {
    // Número válido basta, mesmo sem tipo declarado.
    expect(normalizedIdentification(undefined, "12345678909")).toEqual({
      type: "CPF",
      number: "12345678909",
    });
  });

  it("retorna null quando falta o número", () => {
    expect(normalizedIdentification("CPF", undefined)).toBeNull();
    expect(normalizedIdentification(undefined, undefined)).toBeNull();
  });
});

describe("parsePhone", () => {
  it("extrai DDD+número de um celular mascarado", () => {
    expect(parsePhone("(54) 99999-9999")).toEqual({
      area_code: "54",
      number: "999999999",
    });
  });

  it("extrai DDD+número de um fixo mascarado", () => {
    expect(parsePhone("(54) 3222-1111")).toEqual({
      area_code: "54",
      number: "32221111",
    });
  });

  it("aceita já sem máscara e com +55", () => {
    expect(parsePhone("5554999999999")).toEqual({
      area_code: "54",
      number: "999999999",
    });
    expect(parsePhone("54999999999")).toEqual({
      area_code: "54",
      number: "999999999",
    });
  });

  it("retorna undefined pra número curto/vazio/inválido", () => {
    expect(parsePhone("123")).toBeUndefined();
    expect(parsePhone("")).toBeUndefined();
    expect(parsePhone(undefined)).toBeUndefined();
  });
});
