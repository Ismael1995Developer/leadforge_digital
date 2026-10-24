import { describe, it, expect, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  requireProspectWorkerAuth,
  verifyProspectWorkerKey,
} from "./prospect-worker-auth";
import { ServiceUnavailableError, UnauthorizedError } from "@backend/lib/api";

function reqWithKey(key: string | null, headerName = "x-prospect-worker-key") {
  const headers = new Headers();
  if (key !== null) headers.set(headerName, key);
  return new NextRequest(
    "http://localhost/api/internal/prospect/scrape-jobs/claim",
    { headers },
  );
}

describe("verifyProspectWorkerKey", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sem LEADFORGE_PROSPECT_WORKER_KEY configurado, reporta SERVER_NOT_CONFIGURED", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "");
    expect(verifyProspectWorkerKey(reqWithKey("qualquer"))).toEqual({
      authorized: false,
      reason: "SERVER_NOT_CONFIGURED",
    });
  });

  it("sem header, reporta MISSING_HEADER", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "chave-correta");
    expect(verifyProspectWorkerKey(reqWithKey(null))).toEqual({
      authorized: false,
      reason: "MISSING_HEADER",
    });
  });

  it("com chave errada do MESMO comprimento, reporta INVALID_KEY", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "chave-correta");
    // "chave-correta" e "chave-erradax" têm 13 caracteres cada.
    expect(verifyProspectWorkerKey(reqWithKey("chave-erradax"))).toEqual({
      authorized: false,
      reason: "INVALID_KEY",
    });
  });

  it("com chave de comprimento diferente, reporta INVALID_KEY sem lançar", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "chave-correta");
    // timingSafeEqual lançaria em buffers de tamanhos diferentes; comparar os
    // digests SHA-256 evita isso — este teste trava essa garantia.
    expect(() => verifyProspectWorkerKey(reqWithKey("x"))).not.toThrow();
    expect(verifyProspectWorkerKey(reqWithKey("x"))).toEqual({
      authorized: false,
      reason: "INVALID_KEY",
    });
    expect(
      verifyProspectWorkerKey(
        reqWithKey("chave-correta-com-sufixo-bem-mais-longo"),
      ),
    ).toEqual({ authorized: false, reason: "INVALID_KEY" });
  });

  it("com header vazio, reporta MISSING_HEADER (string vazia não autentica)", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "chave-correta");
    expect(verifyProspectWorkerKey(reqWithKey(""))).toEqual({
      authorized: false,
      reason: "MISSING_HEADER",
    });
  });

  it("com chave correta, autoriza", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "chave-correta");
    expect(verifyProspectWorkerKey(reqWithKey("chave-correta"))).toEqual({
      authorized: true,
    });
  });

  it("aceita o header em qualquer capitalização", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "chave-correta");
    for (const name of [
      "X-Prospect-Worker-Key",
      "x-prospect-worker-key",
      "X-PROSPECT-WORKER-KEY",
    ]) {
      expect(
        verifyProspectWorkerKey(reqWithKey("chave-correta", name)),
      ).toEqual({ authorized: true });
    }
  });
});

describe("requireProspectWorkerAuth (contrato das rotas internas de scraping)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sem LEADFORGE_PROSPECT_WORKER_KEY configurado, lança ServiceUnavailableError", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "");
    expect(() => requireProspectWorkerAuth(reqWithKey("qualquer"))).toThrow(
      ServiceUnavailableError,
    );
  });

  it("sem header, lança UnauthorizedError", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "chave-correta");
    expect(() => requireProspectWorkerAuth(reqWithKey(null))).toThrow(
      UnauthorizedError,
    );
  });

  it("com header errado, lança UnauthorizedError", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "chave-correta");
    expect(() => requireProspectWorkerAuth(reqWithKey("chave-errada"))).toThrow(
      UnauthorizedError,
    );
  });

  it("com header correto, não lança", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "chave-correta");
    expect(() =>
      requireProspectWorkerAuth(reqWithKey("chave-correta")),
    ).not.toThrow();
  });

  it("nenhuma mensagem de erro vaza a chave configurada ou a recebida", () => {
    vi.stubEnv("LEADFORGE_PROSPECT_WORKER_KEY", "segredo-do-servidor");
    try {
      requireProspectWorkerAuth(reqWithKey("segredo-enviado"));
      throw new Error("deveria ter lançado");
    } catch (err) {
      const texto = err instanceof Error ? `${err.name} ${err.message}` : "";
      expect(texto).not.toContain("segredo-do-servidor");
      expect(texto).not.toContain("segredo-enviado");
    }
  });
});
