import { describe, it, expect } from "vitest";
import { normalizedIdentification } from "./mercadopago";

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
