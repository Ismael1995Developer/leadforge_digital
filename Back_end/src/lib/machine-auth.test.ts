import { describe, it, expect, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { requireMachineAuth } from "./machine-auth";
import { ServiceUnavailableError, UnauthorizedError } from "@backend/lib/api";

function reqWithSecret(secret: string | null) {
  const headers = new Headers();
  if (secret !== null) headers.set("x-n8n-machine-secret", secret);
  return new NextRequest("http://localhost/api/machine/test", { headers });
}

describe("requireMachineAuth", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sem N8N_MACHINE_SECRET configurado, lança ServiceUnavailableError", () => {
    vi.stubEnv("N8N_MACHINE_SECRET", "");
    expect(() => requireMachineAuth(reqWithSecret("qualquer"))).toThrow(
      ServiceUnavailableError,
    );
  });

  it("sem header, lança UnauthorizedError", () => {
    vi.stubEnv("N8N_MACHINE_SECRET", "segredo-correto");
    expect(() => requireMachineAuth(reqWithSecret(null))).toThrow(
      UnauthorizedError,
    );
  });

  it("com header errado, lança UnauthorizedError", () => {
    vi.stubEnv("N8N_MACHINE_SECRET", "segredo-correto");
    expect(() => requireMachineAuth(reqWithSecret("segredo-errado"))).toThrow(
      UnauthorizedError,
    );
  });

  it("com header correto, não lança", () => {
    vi.stubEnv("N8N_MACHINE_SECRET", "segredo-correto");
    expect(() =>
      requireMachineAuth(reqWithSecret("segredo-correto")),
    ).not.toThrow();
  });

  // O backend NestJS entrega um `Request` padrão da web, não um NextRequest:
  // o guard decide igual nos dois.
  it("aceita um Request padrão (fora do Next) com a mesma decisão", () => {
    vi.stubEnv("N8N_MACHINE_SECRET", "segredo-correto");
    const padrao = (s: string) =>
      new Request("http://localhost/api/machine/test", {
        headers: { "x-n8n-machine-secret": s },
      });
    expect(() => requireMachineAuth(padrao("segredo-correto"))).not.toThrow();
    expect(() => requireMachineAuth(padrao("segredo-errado"))).toThrow(
      UnauthorizedError,
    );
  });
});
