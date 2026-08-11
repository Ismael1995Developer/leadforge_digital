import { describe, it, expect } from "vitest";
import { validatePublishPreconditions } from "./preconditions";

const VALID = {
  postStatus: "APROVADO" as const,
  integrationStatus: "CONNECTED" as const,
  hasIntegrationExternalId: true,
  hasHttpsMedia: true,
  jobStatus: "AGENDADO" as const,
};

describe("validatePublishPreconditions", () => {
  it("passa quando tudo está ok", () => {
    expect(validatePublishPreconditions(VALID)).toEqual({ ok: true });
  });

  it("bloqueia conteúdo sem aprovação (cenário 7)", () => {
    const result = validatePublishPreconditions({
      ...VALID,
      postStatus: "RASCUNHO",
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/aprovado/i);
  });

  it("bloqueia integração desativada (cenário 8)", () => {
    const result = validatePublishPreconditions({
      ...VALID,
      integrationStatus: "DISABLED",
    });
    expect(result.ok).toBe(false);
  });

  it("bloqueia integração ausente (null)", () => {
    const result = validatePublishPreconditions({
      ...VALID,
      integrationStatus: null,
    });
    expect(result.ok).toBe(false);
  });

  it("bloqueia sem ID de página/conta configurado", () => {
    const result = validatePublishPreconditions({
      ...VALID,
      hasIntegrationExternalId: false,
    });
    expect(result.ok).toBe(false);
  });

  it("bloqueia mídia sem URL HTTPS pública", () => {
    const result = validatePublishPreconditions({
      ...VALID,
      hasHttpsMedia: false,
    });
    expect(result.ok).toBe(false);
  });

  it("bloqueia job já publicado (cenário 11)", () => {
    const result = validatePublishPreconditions({
      ...VALID,
      jobStatus: "PUBLICADO",
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/já foi publicado/i);
  });

  it("bloqueia job já em processamento (evita corrida com publish-now duplo)", () => {
    const result = validatePublishPreconditions({
      ...VALID,
      jobStatus: "PROCESSANDO",
    });
    expect(result.ok).toBe(false);
  });
});
