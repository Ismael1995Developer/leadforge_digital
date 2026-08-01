import { describe, it, expect, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { requireN8nApiKey } from "./auth";
import { ServiceUnavailableError, UnauthorizedError } from "@/lib/api";

function reqWithKey(key: string | null) {
  const headers = new Headers();
  if (key !== null) headers.set("x-n8n-key", key);
  return new NextRequest(
    "http://localhost/api/internal/social-publications/claim-due",
    { headers },
  );
}

describe("requireN8nApiKey (cenário 10 — chave interna inválida)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sem LEADFORGE_N8N_API_KEY configurado, lança ServiceUnavailableError", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "");
    expect(() => requireN8nApiKey(reqWithKey("qualquer"))).toThrow(
      ServiceUnavailableError,
    );
  });

  it("sem header, lança UnauthorizedError", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "chave-correta");
    expect(() => requireN8nApiKey(reqWithKey(null))).toThrow(UnauthorizedError);
  });

  it("com header errado, lança UnauthorizedError", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "chave-correta");
    expect(() => requireN8nApiKey(reqWithKey("chave-errada"))).toThrow(
      UnauthorizedError,
    );
  });

  it("com header correto, não lança", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "chave-correta");
    expect(() => requireN8nApiKey(reqWithKey("chave-correta"))).not.toThrow();
  });
});
