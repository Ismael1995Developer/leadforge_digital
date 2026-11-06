import { afterEach, describe, expect, it } from "vitest";

import { publicSignupEnabled, signupTurnstileConfigured } from "./access";
import { provisionIdempotencyKey } from "./key";
import { concludeBodySchema, signupBodySchema } from "./validation";

const base = {
  organizationName: "Oficina Norte",
  email: "Pessoa@Example.com",
  password: "senha-longa",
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
