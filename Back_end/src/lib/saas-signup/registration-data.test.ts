import { describe, expect, it } from "vitest";

import {
  REGISTRATION_REQUIRED_FIELDS,
  registrationDataBodySchema,
  registrationDataRequired,
  registrationMissingFields,
} from "./registration-data";

const COMPLETE = {
  contactName: "Maria Exemplo Teste",
  personType: "PF",
  cpfCnpj: "12345678909",
  phone: "11999990000",
  zipCode: "01001000",
  streetName: "Praça Exemplo",
  streetNumber: "10",
  neighborhood: "Centro",
  city: "São Paulo",
  state: "SP",
};

describe("dados cadastrais do teste pelo Google (Feature-077)", () => {
  it("só a conta criada pelo Google é obrigada", () => {
    expect(registrationDataRequired("google")).toBe(true);
    expect(registrationDataRequired("password")).toBe(false);
    expect(registrationDataRequired("microsoft")).toBe(false);
    expect(registrationDataRequired(null)).toBe(false);
  });

  it("sem rascunho nem data, falta tudo", () => {
    expect(registrationMissingFields(null, null)).toEqual([
      ...REGISTRATION_REQUIRED_FIELDS,
    ]);
  });

  it("completo, não falta nada; complemento é opcional", () => {
    expect(registrationMissingFields(COMPLETE, new Date("1990-01-01"))).toEqual(
      [],
    );
  });

  it("vazio ou só espaços conta como faltando, e a data também", () => {
    expect(
      registrationMissingFields(
        { ...COMPLETE, phone: "  ", cpfCnpj: null },
        null,
      ),
    ).toEqual(["cpfCnpj", "phone", "birthDate"]);
  });

  it("o corpo recusa campo a mais e aceita parcial", () => {
    expect(
      registrationDataBodySchema.safeParse({ phone: "11999990000" }).success,
    ).toBe(true);
    expect(
      registrationDataBodySchema.safeParse({ email: "x@exemplo.test" }).success,
    ).toBe(false);
    expect(
      registrationDataBodySchema.safeParse({ personType: "XX" }).success,
    ).toBe(false);
  });
});
