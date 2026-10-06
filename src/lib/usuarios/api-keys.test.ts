import { describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { apiKeyStatus, generateApiKey, hashApiKey } from "./api-keys";

describe("generateApiKey", () => {
  it("formato lfk_<8 hex>_<segredo>, com o prefixo visível no começo", () => {
    const { key, prefix } = generateApiKey();
    expect(key).toMatch(/^lfk_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/);
    expect(prefix).toMatch(/^lfk_[0-9a-f]{8}$/);
    expect(key.startsWith(`${prefix}_`)).toBe(true);
  });

  it("nunca repete", () => {
    const keys = new Set(
      Array.from({ length: 200 }, () => generateApiKey().key),
    );
    expect(keys.size).toBe(200);
  });
});

describe("hashApiKey", () => {
  it("SHA-256 em hex, estável, sem conter a chave", () => {
    const { key } = generateApiKey();
    const hash = hashApiKey(key);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKey(key)).toBe(hash);
    expect(hash).not.toContain(key.slice(13));
  });
});

describe("apiKeyStatus", () => {
  const now = new Date("2026-10-06T12:00:00Z");

  it("revogada vence qualquer validade", () => {
    expect(
      apiKeyStatus(
        { revokedAt: new Date(now.getTime() - 1), expiresAt: null },
        now,
      ),
    ).toBe("REVOKED");
  });

  it("expirada no instante exato da validade", () => {
    expect(apiKeyStatus({ revokedAt: null, expiresAt: now }, now)).toBe(
      "EXPIRED",
    );
  });

  it("sem validade ou com validade futura é ativa", () => {
    expect(apiKeyStatus({ revokedAt: null, expiresAt: null }, now)).toBe(
      "ACTIVE",
    );
    expect(
      apiKeyStatus(
        { revokedAt: null, expiresAt: new Date(now.getTime() + 1000) },
        now,
      ),
    ).toBe("ACTIVE");
  });
});
