import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ULTRATECH_CHECKOUT_TTL_MS,
  signUltratechCheckoutToken,
  verifyUltratechCheckoutToken,
} from "./ultratech-checkout-token";

const input = {
  kind: "projeto" as const,
  reference: "proj-1",
  valorCentavos: 49900,
};
const original = process.env.AUTH_SECRET;

beforeEach(() => {
  process.env.AUTH_SECRET = "segredo-de-teste-ultratech";
});
afterEach(() => {
  process.env.AUTH_SECRET = original;
});

describe("token do checkout da Ultratech", () => {
  it("ida e volta preserva as claims", () => {
    const now = 1_800_000_000_000;
    const signed = signUltratechCheckoutToken(input, now)!;
    expect(signed.expiresAt).toBe(now + ULTRATECH_CHECKOUT_TTL_MS);
    expect(verifyUltratechCheckoutToken(signed.token, now)).toEqual({
      ...input,
      expiresAt: now + ULTRATECH_CHECKOUT_TTL_MS,
    });
  });

  it("expira", () => {
    const now = 1_800_000_000_000;
    const { token } = signUltratechCheckoutToken(input, now)!;
    expect(
      verifyUltratechCheckoutToken(token, now + ULTRATECH_CHECKOUT_TTL_MS),
    ).not.toBeNull();
    expect(
      verifyUltratechCheckoutToken(token, now + ULTRATECH_CHECKOUT_TTL_MS + 1),
    ).toBeNull();
  });

  it("rejeita payload ou assinatura adulterados", () => {
    const { token } = signUltratechCheckoutToken(input)!;
    const [payload, signature] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ k: "projeto", r: "proj-1", v: 1, e: Date.now() + 1e9 }),
    ).toString("base64url");
    expect(verifyUltratechCheckoutToken(`${forged}.${signature}`)).toBeNull();
    expect(verifyUltratechCheckoutToken(`${payload}.${signature}x`)).toBeNull();
    expect(verifyUltratechCheckoutToken(`${payload}.`)).toBeNull();
    expect(verifyUltratechCheckoutToken(`${token}.extra`)).toBeNull();
    expect(verifyUltratechCheckoutToken("lixo")).toBeNull();
    expect(verifyUltratechCheckoutToken("a".repeat(700))).toBeNull();
  });

  it("não vale com outro segredo nem sem segredo", () => {
    const { token } = signUltratechCheckoutToken(input)!;
    process.env.AUTH_SECRET = "outro-segredo";
    expect(verifyUltratechCheckoutToken(token)).toBeNull();
    process.env.AUTH_SECRET = "";
    expect(verifyUltratechCheckoutToken(token)).toBeNull();
    expect(signUltratechCheckoutToken(input)).toBeNull();
  });

  it("não assina pedido sem valor ou com dados inválidos", () => {
    expect(
      signUltratechCheckoutToken({ ...input, valorCentavos: 0 }),
    ).toBeNull();
    expect(
      signUltratechCheckoutToken({ ...input, valorCentavos: 10.5 }),
    ).toBeNull();
    expect(signUltratechCheckoutToken({ ...input, reference: "" })).toBeNull();
  });

  it("um token de sessão de outro uso não valida aqui", () => {
    const { token } = signUltratechCheckoutToken(input)!;
    const [payload] = token.split(".");
    // Mesma chave, sem o prefixo de domínio: assinatura diferente.
    const otherDomain = createHmac("sha256", process.env.AUTH_SECRET!)
      .update(`checkout-session:v1:${payload}`)
      .digest("base64url");
    expect(
      verifyUltratechCheckoutToken(`${payload}.${otherDomain}`),
    ).toBeNull();
  });
});
