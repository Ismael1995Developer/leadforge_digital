import { describe, expect, it } from "vitest";
import { assertSameOriginJson, RequestGuardError } from "./request-guard";
import { quoteHash, type Quote } from "./quote";
import {
  idempotencyKeySchema,
  simulateRequestSchema,
  subscribeRequestSchema,
} from "./validation";

const ORIGINS = ["https://app.exemplo.test"];
const base = {
  contentType: "application/json",
  origin: "https://app.exemplo.test",
  secFetchSite: "same-origin",
  allowedOrigins: ORIGINS,
  allowLoopback: false,
};
const reason = (input: Parameters<typeof assertSameOriginJson>[0]) => {
  try {
    assertSameOriginJson(input);
    return null;
  } catch (error) {
    return error instanceof RequestGuardError ? error.reason : "outro";
  }
};

describe("CSRF das rotas de assinatura", () => {
  it("aceita JSON da mesma origem", () => {
    expect(reason(base)).toBeNull();
    expect(reason({ ...base, secFetchSite: null })).toBeNull();
    expect(
      reason({ ...base, contentType: "application/json; charset=utf-8" }),
    ).toBeNull();
  });

  it("recusa corpo que não é JSON, origem ausente, desconhecida ou cross-site", () => {
    expect(reason({ ...base, contentType: "text/plain" })).toBe("content_type");
    expect(
      reason({ ...base, contentType: "application/x-www-form-urlencoded" }),
    ).toBe("content_type");
    expect(reason({ ...base, contentType: null })).toBe("content_type");
    expect(reason({ ...base, origin: null })).toBe("origin_missing");
    expect(reason({ ...base, origin: "https://mal.exemplo.test" })).toBe(
      "origin_not_allowed",
    );
    expect(reason({ ...base, secFetchSite: "cross-site" })).toBe("cross_site");
    expect(reason({ ...base, secFetchSite: "same-site" })).toBe("cross_site");
  });

  it("loopback só quando permitido (fora de produção)", () => {
    const local = { ...base, origin: "http://localhost:3000" };
    expect(reason(local)).toBe("origin_not_allowed");
    expect(reason({ ...local, allowLoopback: true })).toBeNull();
    // um host que apenas começa como localhost não é loopback
    expect(
      reason({
        ...local,
        origin: "http://localhost.mal.test",
        allowLoopback: true,
      }),
    ).toBe("origin_not_allowed");
  });
});

describe("hash da cotação", () => {
  const quote: Quote = {
    organizationId: "org-1",
    productKey: "leadforge_flow",
    productId: "prod-1",
    offerVersionId: "ver-1",
    packageCode: "plus",
    billingCycle: "monthly",
    amountCents: 1000,
    currency: "BRL",
    termsVersion: "t1",
    issuedAt: "2032-01-10T15:00:00.000Z",
    expiresAt: "2032-01-10T15:15:00.000Z",
  };

  it("é determinístico e muda com qualquer campo que o aceite cobre", () => {
    const hash = quoteHash(quote);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(quoteHash({ ...quote })).toBe(hash);
    for (const change of [
      { organizationId: "org-2" },
      { productId: "prod-2" },
      { offerVersionId: "ver-2" },
      { packageCode: "premium" as const },
      { billingCycle: "yearly" as const },
      { amountCents: 1001 },
      { termsVersion: "t2" },
      { issuedAt: "2032-01-10T15:00:01.000Z" },
    ]) {
      expect(
        quoteHash({ ...quote, ...change }),
        JSON.stringify(change),
      ).not.toBe(hash);
    }
    // expiresAt é derivado da emissão: não entra no hash
    expect(quoteHash({ ...quote, expiresAt: "2099-01-01T00:00:00.000Z" })).toBe(
      hash,
    );
  });
});

describe("corpos aceitos", () => {
  const body = {
    productKey: "leadforge_flow",
    packageCode: "plus",
    billingCycle: "monthly",
    quote: { hash: "a".repeat(64), issuedAt: "2032-01-10T15:00:00.000Z" },
    consent: { accepted: true, termsVersion: "t1" },
  };

  it("contratar só aceita o que o servidor espera", () => {
    expect(subscribeRequestSchema.safeParse(body).success).toBe(true);
    for (const bad of [
      { ...body, amountCents: 1 },
      { ...body, organizationId: "x" },
      { ...body, packageCode: "free" },
      { ...body, consent: { accepted: false, termsVersion: "t1" } },
      { ...body, consent: { termsVersion: "t1" } },
      { ...body, quote: { ...body.quote, hash: "xyz" } },
      { ...body, quote: { ...body.quote, extra: 1 } },
      { ...body, quote: { hash: body.quote.hash, issuedAt: "ontem" } },
    ]) {
      expect(subscribeRequestSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("simulação e chave de idempotência", () => {
    expect(
      simulateRequestSchema.safeParse({
        subscriptionId: "abcdefgh12",
        result: "approved",
      }).success,
    ).toBe(true);
    expect(
      simulateRequestSchema.safeParse({
        subscriptionId: "abcdefgh12",
        result: "charged_back",
      }).success,
    ).toBe(false);
    expect(idempotencyKeySchema.safeParse("a".repeat(16)).success).toBe(true);
    expect(idempotencyKeySchema.safeParse("curta").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("a b".repeat(8)).success).toBe(false);
    expect(idempotencyKeySchema.safeParse("a".repeat(101)).success).toBe(false);
  });
});
