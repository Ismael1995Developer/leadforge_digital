import { describe, it, expect, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { requireN8nApiKey, verifyN8nApiKey } from "./n8n-auth";
import { ServiceUnavailableError, UnauthorizedError } from "@backend/lib/api";

function reqWithKey(key: string | null, headerName = "x-n8n-key") {
  const headers = new Headers();
  if (key !== null) headers.set(headerName, key);
  return new NextRequest(
    "http://localhost/api/internal/social-publications/claim-due",
    { headers },
  );
}

describe("verifyN8nApiKey", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sem LEADFORGE_N8N_API_KEY configurado, reporta SERVER_NOT_CONFIGURED", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "");
    expect(verifyN8nApiKey(reqWithKey("qualquer"))).toEqual({
      authorized: false,
      reason: "SERVER_NOT_CONFIGURED",
    });
  });

  it("sem header, reporta MISSING_HEADER", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "chave-correta");
    expect(verifyN8nApiKey(reqWithKey(null))).toEqual({
      authorized: false,
      reason: "MISSING_HEADER",
    });
  });

  it("com chave errada do MESMO comprimento, reporta INVALID_KEY", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "chave-correta");
    // "chave-correta" e "chave-erradax" têm 13 caracteres cada.
    expect(verifyN8nApiKey(reqWithKey("chave-erradax"))).toEqual({
      authorized: false,
      reason: "INVALID_KEY",
    });
  });

  it("com chave de comprimento diferente, reporta INVALID_KEY sem lançar", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "chave-correta");
    // timingSafeEqual lançaria em buffers de tamanhos diferentes; comparar os
    // digests SHA-256 evita isso — este teste trava essa garantia.
    expect(() => verifyN8nApiKey(reqWithKey("x"))).not.toThrow();
    expect(verifyN8nApiKey(reqWithKey("x"))).toEqual({
      authorized: false,
      reason: "INVALID_KEY",
    });
    expect(
      verifyN8nApiKey(reqWithKey("chave-correta-com-sufixo-bem-mais-longo")),
    ).toEqual({ authorized: false, reason: "INVALID_KEY" });
  });

  it("com header vazio, reporta MISSING_HEADER (string vazia não autentica)", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "chave-correta");
    expect(verifyN8nApiKey(reqWithKey(""))).toEqual({
      authorized: false,
      reason: "MISSING_HEADER",
    });
  });

  it("com chave correta, autoriza", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "chave-correta");
    expect(verifyN8nApiKey(reqWithKey("chave-correta"))).toEqual({
      authorized: true,
    });
  });

  it("aceita o header em qualquer capitalização", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "chave-correta");
    for (const name of ["X-N8N-Key", "x-n8n-key", "X-N8N-KEY"]) {
      expect(verifyN8nApiKey(reqWithKey("chave-correta", name))).toEqual({
        authorized: true,
      });
    }
  });
});

describe("requireN8nApiKey (contrato das rotas internas já existentes)", () => {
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

  it("nenhuma mensagem de erro vaza a chave configurada ou a recebida", () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "segredo-do-servidor");
    try {
      requireN8nApiKey(reqWithKey("segredo-enviado"));
      throw new Error("deveria ter lançado");
    } catch (err) {
      const texto = err instanceof Error ? `${err.name} ${err.message}` : "";
      expect(texto).not.toContain("segredo-do-servidor");
      expect(texto).not.toContain("segredo-enviado");
    }
  });
});
