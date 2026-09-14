import { describe, expect, it } from "vitest";
import { getIntegrationStatusLabel } from "./types";

describe("getIntegrationStatusLabel", () => {
  it("mostra Configurado antes de validar o Umami", () => {
    expect(getIntegrationStatusLabel("UMAMI", "PENDING", null)).toBe(
      "Configurado",
    );
  });

  it("não mostra Conectado quando existe erro 401", () => {
    expect(
      getIntegrationStatusLabel(
        "UMAMI",
        "CONNECTED",
        "Falha de autenticação no Umami.",
      ),
    ).toBe("Erro de autenticação");
  });

  it("preserva os rótulos das demais plataformas", () => {
    expect(getIntegrationStatusLabel("META_ADS", "CONNECTED", null)).toBe(
      "Conectado",
    );
  });
});
