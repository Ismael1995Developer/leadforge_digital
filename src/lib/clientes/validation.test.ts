import { describe, it, expect } from "vitest";
import { createClientSchema, updateClientSchema } from "./validation";

const validPF = { personType: "PF" as const, cpfCnpj: "123.456.789-09" };
const validPJ = { personType: "PJ" as const, cpfCnpj: "11.222.333/0001-81" };

describe("createClientSchema", () => {
  it("aceita um cliente mínimo com documento válido", () => {
    const r = createClientSchema.safeParse({
      companyName: "Salão da Ana",
      ...validPF,
    });
    expect(r.success).toBe(true);
  });

  it("exige companyName com ao menos 2 caracteres", () => {
    const r = createClientSchema.safeParse({ companyName: "A", ...validPF });
    expect(r.success).toBe(false);
  });

  it("rejeita e-mail inválido", () => {
    const r = createClientSchema.safeParse({
      companyName: "Pet Shop X",
      email: "não-é-email",
      ...validPF,
    });
    expect(r.success).toBe(false);
  });

  it("normaliza strings vazias para undefined (campos opcionais)", () => {
    const r = createClientSchema.safeParse({
      companyName: "Clínica Y",
      contactName: "",
      email: "",
      notes: "   ",
      ...validPJ,
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.contactName).toBeUndefined();
      expect(r.data.email).toBeUndefined();
      expect(r.data.notes).toBeUndefined();
    }
  });

  it("aceita status válido e rejeita inválido", () => {
    expect(
      createClientSchema.safeParse({
        companyName: "Negócio",
        status: "ACTIVE",
        ...validPF,
      }).success,
    ).toBe(true);
    expect(
      createClientSchema.safeParse({
        companyName: "Negócio",
        status: "XPTO",
        ...validPF,
      }).success,
    ).toBe(false);
  });

  it("valida o formato da data de início", () => {
    expect(
      createClientSchema.safeParse({
        companyName: "Negócio",
        startDate: "2026-06-22",
        ...validPF,
      }).success,
    ).toBe(true);
    expect(
      createClientSchema.safeParse({
        companyName: "Negócio",
        startDate: "22/06/2026",
        ...validPF,
      }).success,
    ).toBe(false);
  });

  // Obrigatoriedade de personType/cpfCnpj — o Mercado Pago recusa Pix/boleto
  // sem documento válido do pagador (ver lib/pagamentos), então o cadastro
  // não pode mais permitir salvar um cliente sem isso.
  it("rejeita sem personType/cpfCnpj", () => {
    expect(
      createClientSchema.safeParse({ companyName: "Sem doc" }).success,
    ).toBe(false);
  });

  it("rejeita CNPJ com dígito verificador inválido (o bug real do 'G e M')", () => {
    const r = createClientSchema.safeParse({
      companyName: "G e M",
      personType: "PJ",
      cpfCnpj: "20.031.385/0001-25",
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0].path).toEqual(["cpfCnpj"]);
    }
  });

  it("aceita CPF/CNPJ válidos", () => {
    expect(
      createClientSchema.safeParse({ companyName: "PF válido", ...validPF })
        .success,
    ).toBe(true);
    expect(
      createClientSchema.safeParse({ companyName: "PJ válido", ...validPJ })
        .success,
    ).toBe(true);
  });
});

describe("updateClientSchema", () => {
  it("permite atualização parcial sem tocar no documento", () => {
    const r = updateClientSchema.safeParse({ status: "PAUSED" });
    expect(r.success).toBe(true);
  });

  it("valida o documento quando ele É tocado no PATCH", () => {
    const r = updateClientSchema.safeParse({
      notes: "atualizando",
      personType: "PJ",
      cpfCnpj: "20.031.385/0001-25",
    });
    expect(r.success).toBe(false);
  });
});
