import { afterEach, describe, expect, it } from "vitest";
import {
  authorizedEmailOrigin,
  authorizedRedirectOrigin,
  trustedClientIp,
} from "./public-origin";

const KEYS = [
  "NEXT_PUBLIC_BASE_URL",
  "AUTH_URL",
  "NEXTAUTH_URL",
  "TRUSTED_PROXY",
] as const;

const previous = Object.fromEntries(
  KEYS.map((key) => [key, process.env[key]]),
) as Record<(typeof KEYS)[number], string | undefined>;

afterEach(() => {
  for (const key of KEYS) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

function headers(values: Record<string, string>) {
  return {
    headers: {
      get(name: string) {
        return values[name.toLowerCase()] ?? null;
      },
    },
  };
}

describe("origem autorizada", () => {
  it("o link de e-mail ignora o Host e usa a origem pública", () => {
    process.env.NEXT_PUBLIC_BASE_URL = "https://leadforgedigital.com.br";
    delete process.env.AUTH_URL;
    delete process.env.NEXTAUTH_URL;
    expect(authorizedEmailOrigin()).toBe("https://leadforgedigital.com.br");
  });

  it("redirect de loopback fica no host local mesmo com origem pública", () => {
    process.env.NEXT_PUBLIC_BASE_URL = "https://leadforgedigital.com.br";
    expect(authorizedRedirectOrigin("127.0.0.1:3108")).toBe(
      "http://127.0.0.1:3108",
    );
  });

  it("Host fora da lista não vira destino", () => {
    process.env.NEXT_PUBLIC_BASE_URL = "https://leadforgedigital.com.br";
    expect(authorizedRedirectOrigin("evil.example")).toBe(
      "https://leadforgedigital.com.br",
    );
  });

  it("sem origem configurada, Host alheio não produz destino", () => {
    delete process.env.NEXT_PUBLIC_BASE_URL;
    delete process.env.AUTH_URL;
    delete process.env.NEXTAUTH_URL;
    expect(authorizedRedirectOrigin("evil.example")).toBeNull();
  });

  it("IP só entra na chave quando o proxy confiável está declarado", () => {
    delete process.env.TRUSTED_PROXY;
    expect(
      trustedClientIp(
        headers({
          "cf-connecting-ip": "203.0.113.8",
          "x-forwarded-for": "198.51.100.9",
        }),
      ),
    ).toBe("direct");
    process.env.TRUSTED_PROXY = "cloudflare";
    expect(
      trustedClientIp(headers({ "x-forwarded-for": "198.51.100.9" })),
    ).toBe("untrusted");
    // SEC-009: CF-Connecting-IP não é lido direto; vale o X-Real-IP do proxy.
    expect(
      trustedClientIp(headers({ "cf-connecting-ip": "203.0.113.8" })),
    ).toBe("untrusted");
    expect(
      trustedClientIp(
        headers({
          "x-real-ip": "203.0.113.8",
          "cf-connecting-ip": "192.0.2.99",
        }),
      ),
    ).toBe("203.0.113.8");
  });
});
