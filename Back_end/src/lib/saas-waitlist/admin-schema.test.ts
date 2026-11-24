import { describe, expect, it } from "vitest";
import {
  RETENTION_MONTHS,
  normalizeEmbedOrigin,
  waitlistCreateSchema,
  waitlistUpdateSchema,
} from "./admin";

describe("sites autorizados a incorporar a lista", () => {
  it("aceita só origem https, sem caminho, credencial nem curinga", () => {
    expect(normalizeEmbedOrigin("https://meusite.com.br")).toBe(
      "https://meusite.com.br",
    );
    expect(normalizeEmbedOrigin(" https://MeuSite.com.br/ ")).toBe(
      "https://meusite.com.br",
    );
    expect(normalizeEmbedOrigin("http://meusite.com.br")).toBeNull();
    expect(normalizeEmbedOrigin("https://meusite.com.br/pagina")).toBeNull();
    expect(normalizeEmbedOrigin("https://*.meusite.com.br")).toBeNull();
    expect(normalizeEmbedOrigin("https://u:p@meusite.com.br")).toBeNull();
    expect(normalizeEmbedOrigin("javascript:alert(1)")).toBeNull();
    expect(normalizeEmbedOrigin("não é endereço")).toBeNull();
  });

  it("a criação normaliza e recusa origem inválida", () => {
    const base = {
      productKey: "erp_juridico",
      slug: "novidade",
      campaign: "c",
      title: "Título",
      description: "Descrição",
      purpose: "Avisar do lançamento",
      consentText: "Aceito receber o aviso",
    };
    const ok = waitlistCreateSchema.parse({
      ...base,
      embedOrigins: ["https://MeuSite.com.br/"],
    });
    expect(ok.embedOrigins).toEqual(["https://meusite.com.br"]);
    expect(
      waitlistCreateSchema.safeParse({
        ...base,
        embedOrigins: ["http://inseguro.com"],
      }).success,
    ).toBe(false);
    expect(waitlistCreateSchema.parse(base).embedOrigins).toEqual([]);
  });
});

describe("edição parcial da lista (regressão: padrões não apagam o que não veio)", () => {
  it("só o campo enviado aparece no resultado", () => {
    expect(waitlistUpdateSchema.parse({ title: "Novo" })).toEqual({
      title: "Novo",
    });
    expect(waitlistUpdateSchema.parse({ status: "CLOSED" })).toEqual({
      status: "CLOSED",
    });
  });
});

describe("retenção", () => {
  it("anonimiza 3 meses depois de a lista fechar (decisão do dono)", () => {
    expect(RETENTION_MONTHS).toBe(3);
  });
});
