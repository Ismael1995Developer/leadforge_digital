import { afterEach, describe, expect, it } from "vitest";

import { publicSignupEnabled, signupTurnstileConfigured } from "./access";
import { provisionIdempotencyKey } from "./key";
import { concludeBodySchema, signupBodySchema } from "./validation";

const contact = {
  fullName: "Maria da Silva",
  personType: "PF" as const,
  cpfCnpj: "529.982.247-25",
  phone: "(51) 99999-0000",
  zipCode: "90010-000",
  streetName: "Rua das Flores",
  streetNumber: "100",
  neighborhood: "Centro",
  city: "Porto Alegre",
  state: "rs",
};

const base = {
  organizationName: "Oficina Norte",
  email: "Pessoa@Example.com",
  password: "senha-longa",
  contact,
};

describe("cadastro público — entrada", () => {
  const previousFlag = process.env.SAAS_PUBLIC_SIGNUP;
  const previousTurnstile = process.env.TURNSTILE_SECRET_KEY;

  afterEach(() => {
    if (previousFlag === undefined) delete process.env.SAAS_PUBLIC_SIGNUP;
    else process.env.SAAS_PUBLIC_SIGNUP = previousFlag;
    if (previousTurnstile === undefined) {
      delete process.env.TURNSTILE_SECRET_KEY;
    } else process.env.TURNSTILE_SECRET_KEY = previousTurnstile;
  });

  it("a flag nasce desligada e o Turnstile ausente não conta como configurado", () => {
    delete process.env.SAAS_PUBLIC_SIGNUP;
    delete process.env.TURNSTILE_SECRET_KEY;
    expect(publicSignupEnabled()).toBe(false);
    expect(signupTurnstileConfigured()).toBe(false);
    process.env.SAAS_PUBLIC_SIGNUP = "true";
    expect(publicSignupEnabled()).toBe(true);
  });

  it("recusa organização, data, produto e chave vindos do browser", () => {
    for (const extra of [
      { organizationId: "org-1" },
      { endsAt: "2030-01-01T00:00:00.000Z" },
      { productKey: "erp_juridico" },
      { idempotencyKey: "chave-do-cliente" },
    ]) {
      expect(signupBodySchema.safeParse({ ...base, ...extra }).success).toBe(
        false,
      );
    }
  });

  it("aceita o mínimo e normaliza o e-mail", () => {
    const parsed = signupBodySchema.parse(base);
    expect(parsed.email).toBe("pessoa@example.com");
    expect(parsed.organizationName).toBe("Oficina Norte");
  });

  it("exige os dados cadastrais e normaliza a UF", () => {
    const semDados: Partial<typeof base> = { ...base };
    delete semDados.contact;
    expect(signupBodySchema.safeParse(semDados).success).toBe(false);
    expect(signupBodySchema.parse(base).contact.state).toBe("RS");
  });

  it("valida CPF/CNPJ pelo tipo de pessoa", () => {
    const bad = (override: Record<string, unknown>) =>
      signupBodySchema.safeParse({
        ...base,
        contact: { ...contact, ...override },
      });
    expect(bad({ cpfCnpj: "111.111.111-11" }).success).toBe(false);
    // CNPJ válido, mas o tipo é PF
    expect(bad({ cpfCnpj: "11.222.333/0001-81" }).success).toBe(false);
    expect(
      bad({ personType: "PJ", cpfCnpj: "11.222.333/0001-81" }).success,
    ).toBe(true);
    expect(bad({ personType: "PJ", cpfCnpj: "529.982.247-25" }).success).toBe(
      false,
    );
  });

  it("exige nome e sobrenome, telefone com DDD, CEP e endereço", () => {
    const bad = (override: Record<string, unknown>) =>
      signupBodySchema.safeParse({
        ...base,
        contact: { ...contact, ...override },
      }).success;
    expect(bad({ fullName: "Maria" })).toBe(false);
    expect(bad({ phone: "9999" })).toBe(false);
    expect(bad({ zipCode: "123" })).toBe(false);
    expect(bad({ streetName: "" })).toBe(false);
    expect(bad({ state: "RIO" })).toBe(false);
    expect(bad({ complement: undefined })).toBe(true);
  });

  it("a conclusão só aceita adiar ou conceder", () => {
    expect(concludeBodySchema.safeParse({ action: "defer" }).success).toBe(
      true,
    );
    expect(
      concludeBodySchema.safeParse({
        action: "provision",
        organizationId: "org-1",
      }).success,
    ).toBe(false);
  });

  it("a chave de concessão não repete o id do usuário", () => {
    const key = provisionIdempotencyKey("user-1", "leadforge_flow");
    expect(key).toHaveLength(64);
    expect(key).not.toContain("user-1");
    expect(provisionIdempotencyKey("user-1", "leadforge_flow")).toBe(key);
  });
});
