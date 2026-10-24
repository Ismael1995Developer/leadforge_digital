import { describe, expect, it } from "vitest";
import {
  computeClientQualification,
  type ClientQualificationInput,
} from "./qualification";

function base(
  overrides: Partial<ClientQualificationInput> = {},
): ClientQualificationInput {
  return {
    personType: "PF",
    cpfCnpj: "111.444.777-35", // CPF válido (dígito verificador correto)
    companyName: "Fulano de Tal",
    email: "fulano@example.com",
    whatsapp: "51999999999",
    contactName: null,
    ...overrides,
  };
}

describe("computeClientQualification", () => {
  it("client null => não qualificado, missing = ['client']", () => {
    expect(computeClientQualification(null)).toEqual({
      qualified: false,
      missing: ["client"],
    });
  });

  it("PF completo (sem contactName) => qualificado", () => {
    const result = computeClientQualification(base());
    expect(result).toEqual({ qualified: true, missing: [] });
  });

  it("PJ completo (com contactName) => qualificado", () => {
    const result = computeClientQualification(
      base({
        personType: "PJ",
        cpfCnpj: "11.222.333/0001-81", // CNPJ válido
        contactName: "Fulana Responsável",
      }),
    );
    expect(result).toEqual({ qualified: true, missing: [] });
  });

  it("PF sem contactName continua qualificado (responsável só é exigido pra PJ)", () => {
    const result = computeClientQualification(
      base({ personType: "PF", contactName: null }),
    );
    expect(result.qualified).toBe(true);
    expect(result.missing).not.toContain("contactName");
  });

  it("PJ sem contactName => não qualificado, contactName em missing", () => {
    const result = computeClientQualification(
      base({
        personType: "PJ",
        cpfCnpj: "11.222.333/0001-81",
        contactName: null,
      }),
    );
    expect(result.qualified).toBe(false);
    expect(result.missing).toContain("contactName");
  });

  it("CPF inválido (dígito verificador errado) => cpfCnpj em missing", () => {
    const result = computeClientQualification(
      base({ personType: "PF", cpfCnpj: "111.444.777-99" }),
    );
    expect(result.qualified).toBe(false);
    expect(result.missing).toContain("cpfCnpj");
  });

  it("CNPJ inválido (dígito verificador errado) => cpfCnpj em missing", () => {
    const result = computeClientQualification(
      base({ personType: "PJ", cpfCnpj: "11.222.333/0001-99" }),
    );
    expect(result.qualified).toBe(false);
    expect(result.missing).toContain("cpfCnpj");
  });

  it("CPF válido mas personType=PJ => cpfCnpj em missing (dígito não bate pro tipo declarado)", () => {
    const result = computeClientQualification(
      base({ personType: "PJ", cpfCnpj: "111.444.777-35" }),
    );
    expect(result.missing).toContain("cpfCnpj");
  });

  it("e-mail ausente => email em missing", () => {
    const result = computeClientQualification(base({ email: null }));
    expect(result.missing).toContain("email");
  });

  it("e-mail com formato inválido => email em missing", () => {
    const result = computeClientQualification(base({ email: "não-é-email" }));
    expect(result.missing).toContain("email");
  });

  it("whatsapp ausente => whatsapp em missing", () => {
    const result = computeClientQualification(base({ whatsapp: null }));
    expect(result.missing).toContain("whatsapp");
  });

  it("whatsapp com poucos dígitos => whatsapp em missing", () => {
    const result = computeClientQualification(base({ whatsapp: "5199999" }));
    expect(result.missing).toContain("whatsapp");
  });

  it("personType ausente => personType em missing", () => {
    const result = computeClientQualification(base({ personType: null }));
    expect(result.missing).toContain("personType");
  });

  it("companyName ausente/em branco => companyName em missing", () => {
    expect(
      computeClientQualification(base({ companyName: null })).missing,
    ).toContain("companyName");
    expect(
      computeClientQualification(base({ companyName: "   " })).missing,
    ).toContain("companyName");
  });

  it("todos os campos ausentes (PJ) => todos em missing, exceto o que não se aplica", () => {
    const result = computeClientQualification({
      personType: null,
      cpfCnpj: null,
      companyName: null,
      email: null,
      whatsapp: null,
      contactName: null,
    });
    expect(result.qualified).toBe(false);
    expect(result.missing.sort()).toEqual(
      [
        "personType",
        "cpfCnpj",
        "companyName",
        "email",
        "whatsapp",
        // contactName não entra: sem personType definido, não é tratado como PJ.
      ].sort(),
    );
  });

  it("endereço nunca é considerado (não existe no input, e não deveria)", () => {
    // Garantia estrutural: ClientQualificationInput não tem campo de
    // endereço — se alguém adicionar um por engano, este teste não pega
    // isso em runtime, mas o teste de tipos (tsc) travaria a compilação.
    const result = computeClientQualification(base());
    expect(result.missing).not.toContain("zipCode" as never);
  });
});
