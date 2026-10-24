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

  // Os textos vêm de `diagnoseUnauthorized` (analytics/umami-provider.ts) —
  // o selo é lido do texto do erro gravado.
  it("401 sem acesso ao website mantém o selo 'Sem acesso ao website'", () => {
    expect(
      getIntegrationStatusLabel(
        "UMAMI",
        "ERROR",
        "Sem acesso ao website: o usuário do Umami configurado no servidor (UMAMI_USERNAME) não enxerga este site.",
      ),
    ).toBe("Sem acesso ao website");
  });

  it("token recusado nas consultas vira 'Erro de autenticação'", () => {
    expect(
      getIntegrationStatusLabel(
        "UMAMI",
        "ERROR",
        "Falha de autenticação nas consultas: o Umami aceita o login, mas recusa o token.",
      ),
    ).toBe("Erro de autenticação");
  });

  it("preserva os rótulos das demais plataformas", () => {
    expect(getIntegrationStatusLabel("META_ADS", "CONNECTED", null)).toBe(
      "Conectado",
    );
  });
});
