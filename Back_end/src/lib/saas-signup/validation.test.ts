import { afterEach, describe, expect, it } from "vitest";

import { publicSignupEnabled, signupTurnstileConfigured } from "./access";
import { provisionIdempotencyKey } from "./key";
import { resolveSignupProduct, SIGNUP_PRODUCT_KEYS } from "./products";
import {
  ADULT_DECLARATION_VERSION,
  SIGNUP_PRIVACY_VERSION,
  SIGNUP_TERMS_VERSION,
} from "./terms";
import {
  concludeBodySchema,
  signupBodyObject,
  signupBodySchema,
} from "./validation";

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
  acceptTerms: true as const,
  termsVersion: SIGNUP_TERMS_VERSION,
  privacyVersion: SIGNUP_PRIVACY_VERSION,
  birthDate: "1990-05-07",
  adultDeclaration: true as const,
  adultDeclarationVersion: ADULT_DECLARATION_VERSION,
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

  it("exige o aceite dos Termos e da Privacidade nas versões vigentes (033.C3)", () => {
    const sem: Partial<typeof base> = { ...base };
    delete sem.acceptTerms;
    expect(signupBodySchema.safeParse(sem).success).toBe(false);
    expect(
      signupBodySchema.safeParse({ ...base, acceptTerms: false }).success,
    ).toBe(false);
    expect(
      signupBodySchema.safeParse({ ...base, termsVersion: "2020-01" }).success,
    ).toBe(false);
    expect(
      signupBodySchema.safeParse({ ...base, privacyVersion: "x" }).success,
    ).toBe(false);
  });

  it("exige data de nascimento de 18+ e a declaração do ECA Digital (Feature-049)", () => {
    for (const patch of [
      { birthDate: "2015-01-01" },
      { birthDate: "2999-01-01" },
      { birthDate: "1990-02-30" },
      { birthDate: 19900507 },
      { birthDate: undefined },
      { adultDeclaration: false },
      { adultDeclarationVersion: "2020-01" },
    ]) {
      expect(signupBodySchema.safeParse({ ...base, ...patch }).success).toBe(
        false,
      );
    }
    const minor = signupBodySchema.safeParse({
      ...base,
      birthDate: "2015-01-01",
    });
    expect(minor.error?.issues[0]?.message).toContain("18 anos ou mais");
  });

  it("exige os dados cadastrais e normaliza a UF", () => {
    const semDados: Partial<typeof base> = { ...base };
    delete semDados.contact;
    expect(signupBodySchema.safeParse(semDados).success).toBe(false);
    expect(signupBodySchema.parse(base).contact?.state).toBe("RS");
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

describe("produto no cadastro (Feature-032.3)", () => {
  it("a lista fechada tem só Flow e Legispro", () => {
    expect(SIGNUP_PRODUCT_KEYS).toEqual(["leadforge_flow", "erp_juridico"]);
  });

  it("o resolvedor: ausente é Flow, apelido legispro e chave valem, o resto é inválido", () => {
    expect(resolveSignupProduct(undefined)).toEqual({
      ok: true,
      productKey: "leadforge_flow",
    });
    expect(resolveSignupProduct("")).toEqual({
      ok: true,
      productKey: "leadforge_flow",
    });
    expect(resolveSignupProduct("legispro")).toEqual({
      ok: true,
      productKey: "erp_juridico",
    });
    expect(resolveSignupProduct("erp_juridico")).toEqual({
      ok: true,
      productKey: "erp_juridico",
    });
    expect(resolveSignupProduct("leadforge_flow")).toEqual({
      ok: true,
      productKey: "leadforge_flow",
    });
    for (const bad of [
      "tenants",
      "ERP_JURIDICO",
      "Legispro",
      "__proto__",
      "flow",
    ]) {
      expect(resolveSignupProduct(bad)).toEqual({ ok: false });
    }
  });

  it("o campo produto do corpo aceita só o que o resolvedor aceita", () => {
    const produto = signupBodyObject.shape.produto;
    expect(produto.safeParse(undefined).success).toBe(true);
    expect(produto.safeParse("legispro").success).toBe(true);
    expect(produto.safeParse("erp_juridico").success).toBe(true);
    expect(produto.safeParse("tenants").success).toBe(false);
    expect(produto.safeParse("ERP_JURIDICO").success).toBe(false);
  });

  it("o corpo continua estrito: campo injetado é recusado", () => {
    expect(
      signupBodySchema.safeParse({
        organizationName: "Escritório",
        email: "a@b.co",
        password: "senha-forte-123456",
        productKey: "erp_juridico",
      }).success,
    ).toBe(false);
  });
});
