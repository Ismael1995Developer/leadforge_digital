import { describe, it, expect } from "vitest";
import { createClientSchema, updateClientSchema } from "./validation";

describe("createClientSchema", () => {
  it("aceita um cliente mínimo (só companyName)", () => {
    const r = createClientSchema.safeParse({ companyName: "Salão da Ana" });
    expect(r.success).toBe(true);
  });

  it("exige companyName com ao menos 2 caracteres", () => {
    const r = createClientSchema.safeParse({ companyName: "A" });
    expect(r.success).toBe(false);
  });

  it("rejeita e-mail inválido", () => {
    const r = createClientSchema.safeParse({
      companyName: "Pet Shop X",
      email: "não-é-email",
    });
    expect(r.success).toBe(false);
  });

  it("normaliza strings vazias para undefined", () => {
    const r = createClientSchema.safeParse({
      companyName: "Clínica Y",
      contactName: "",
      email: "",
      notes: "   ",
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
      createClientSchema.safeParse({ companyName: "Negócio", status: "ACTIVE" })
        .success,
    ).toBe(true);
    expect(
      createClientSchema.safeParse({ companyName: "Negócio", status: "XPTO" })
        .success,
    ).toBe(false);
  });

  it("valida o formato da data de início", () => {
    expect(
      createClientSchema.safeParse({
        companyName: "Negócio",
        startDate: "2026-06-22",
      }).success,
    ).toBe(true);
    expect(
      createClientSchema.safeParse({
        companyName: "Negócio",
        startDate: "22/06/2026",
      }).success,
    ).toBe(false);
  });
});

describe("updateClientSchema", () => {
  it("permite atualização parcial (sem companyName)", () => {
    const r = updateClientSchema.safeParse({ status: "PAUSED" });
    expect(r.success).toBe(true);
  });
});
