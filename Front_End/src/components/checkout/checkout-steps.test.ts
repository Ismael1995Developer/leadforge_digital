import { describe, expect, it } from "vitest";
import { checkoutStepError, type CheckoutStepInput } from "./checkout-steps";

const ready: CheckoutStepInput = {
  organizationName: "Oficina Norte",
  email: "maria@example.com",
  password: "senha-segura",
  fullName: "Maria da Silva",
  personType: "PF",
  cpfCnpj: "529.982.247-25",
  phone: "11987654321",
  zipCode: "01001-000",
  streetName: "Rua Direita",
  streetNumber: "10",
  neighborhood: "Sé",
  city: "São Paulo",
  state: "SP",
};

describe("etapas do checkout do LegisPro", () => {
  it("a conta incompleta não avança e não cobra campo dos passos seguintes", () => {
    const issue = checkoutStepError(0, { ...ready, email: "maria" });
    expect(issue).toEqual({ step: 0, message: "Informe um e-mail válido." });
  });

  it("o titular exige nome, documento válido e telefone com DDD", () => {
    expect(checkoutStepError(1, { ...ready, fullName: "Maria" })?.message).toBe(
      "Informe nome e sobrenome.",
    );
    expect(
      checkoutStepError(1, { ...ready, cpfCnpj: "111.111.111-11" })?.message,
    ).toBe("CPF inválido.");
    expect(checkoutStepError(1, { ...ready, phone: "119876" })?.message).toBe(
      "Informe o telefone com DDD.",
    );
  });

  it("o envio final devolve a pessoa ao primeiro passo que ainda falha", () => {
    expect(checkoutStepError(2, { ...ready, password: "curta" })?.step).toBe(0);
    expect(checkoutStepError(2, { ...ready, state: "" })?.message).toBe(
      "Selecione uma UF válida.",
    );
    expect(checkoutStepError(2, ready)).toBeNull();
  });
});
