import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CHECKOUT_SESSION_TTL_MS,
  signCheckoutSession,
  verifyCheckoutSession,
} from "./session-token";

const claims = { dealId: "deal-1", sitePackageId: "pkg-1" };
const original = process.env.AUTH_SECRET;

beforeEach(() => {
  process.env.AUTH_SECRET = "segredo-de-teste-checkout";
});
afterEach(() => {
  process.env.AUTH_SECRET = original;
});

describe("token de sessão do checkout", () => {
  it("ida e volta preserva as claims", () => {
    const token = signCheckoutSession(claims)!;
    expect(token).toBeTruthy();
    expect(verifyCheckoutSession(token)).toEqual(claims);
  });

  it("expira", () => {
    const now = 1_800_000_000_000;
    const token = signCheckoutSession(claims, now)!;
    expect(verifyCheckoutSession(token, now + CHECKOUT_SESSION_TTL_MS)).toEqual(
      claims,
    );
    expect(
      verifyCheckoutSession(token, now + CHECKOUT_SESSION_TTL_MS + 1),
    ).toBeNull();
  });

  it("rejeita adulteração do payload ou da assinatura", () => {
    const token = signCheckoutSession(claims)!;
    const [payload, signature] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ d: "deal-2", p: "pkg-1", e: Date.now() + 1e9 }),
    ).toString("base64url");
    expect(verifyCheckoutSession(`${forged}.${signature}`)).toBeNull();
    expect(verifyCheckoutSession(`${payload}.${signature}x`)).toBeNull();
    expect(verifyCheckoutSession(`${payload}`)).toBeNull();
    expect(verifyCheckoutSession("a.b.c")).toBeNull();
    expect(verifyCheckoutSession("")).toBeNull();
    expect(verifyCheckoutSession(null)).toBeNull();
  });

  it("segredo diferente invalida (revogação global)", () => {
    const token = signCheckoutSession(claims)!;
    process.env.AUTH_SECRET = "outro-segredo";
    expect(verifyCheckoutSession(token)).toBeNull();
  });

  it("sem segredo no servidor nada é assinado nem validado", () => {
    process.env.AUTH_SECRET = "";
    expect(signCheckoutSession(claims)).toBeNull();
    expect(verifyCheckoutSession("qualquer.coisa")).toBeNull();
  });
});
