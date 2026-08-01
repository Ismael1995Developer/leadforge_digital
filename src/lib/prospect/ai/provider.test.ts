/**
 * Testes da camada de IA. A normalização é onde mora o risco real: um LLM
 * erra a forma da resposta com frequência, e o banco não pode receber isso.
 */

import { describe, expect, it, vi } from "vitest";
import { montarPrompt, normalizarAnalise } from "./provider";
import { OllamaProvider } from "./ollama";
import type { EmpresaAvaliavel } from "../types";

const COMPLETA = {
  summary: "Empresa com presença digital fraca.",
  strengths: ["Boa localização"],
  weaknesses: ["Sem site", "Sem WhatsApp"],
  opportunities: ["Criação de site"],
  risks: ["Concorrência ativa"],
  recommendations: ["Iniciar por landing page"],
  conversionProbability: 72,
  priority: "alta",
  nextSteps: ["Ligar para o responsável"],
};

describe("normalizarAnalise", () => {
  it("mantém uma resposta já bem formada", () => {
    expect(normalizarAnalise(COMPLETA)).toEqual(COMPLETA);
  });

  it("converte string solta em lista de um item", () => {
    // Erro comum do modelo: devolver texto onde se pediu array.
    const r = normalizarAnalise({ ...COMPLETA, weaknesses: "Sem site" });
    expect(r.weaknesses).toEqual(["Sem site"]);
  });

  it("limita a probabilidade à faixa 0-100", () => {
    expect(
      normalizarAnalise({ conversionProbability: 150 }).conversionProbability,
    ).toBe(100);
    expect(
      normalizarAnalise({ conversionProbability: -20 }).conversionProbability,
    ).toBe(0);
    expect(
      normalizarAnalise({ conversionProbability: 72.6 }).conversionProbability,
    ).toBe(73);
  });

  it("usa 0 quando a probabilidade não é numérica", () => {
    expect(
      normalizarAnalise({ conversionProbability: "alta" })
        .conversionProbability,
    ).toBe(0);
  });

  it("aceita prioridade em inglês e com acento", () => {
    expect(normalizarAnalise({ priority: "HIGH" }).priority).toBe("alta");
    expect(normalizarAnalise({ priority: "média" }).priority).toBe("media");
    expect(normalizarAnalise({ priority: "Baixa" }).priority).toBe("baixa");
  });

  it("cai em 'media' quando a prioridade é desconhecida", () => {
    expect(normalizarAnalise({ priority: "urgentíssimo" }).priority).toBe(
      "media",
    );
  });

  it("resposta vazia ou nula produz estrutura válida, não quebra", () => {
    for (const entrada of [null, undefined, {}, "texto"]) {
      const r = normalizarAnalise(entrada);
      expect(Array.isArray(r.strengths)).toBe(true);
      expect(typeof r.summary).toBe("string");
      expect(r.priority).toBe("media");
    }
  });

  it("descarta itens vazios das listas", () => {
    const r = normalizarAnalise({
      weaknesses: ["Sem site", "", "  ", "Sem SSL"],
    });
    expect(r.weaknesses).toEqual(["Sem site", "Sem SSL"]);
  });
});

describe("montarPrompt", () => {
  const empresa: EmpresaAvaliavel = {
    name: "Padaria São José",
    city: "Caxias do Sul",
    rating: 3.2,
    reviewCount: 18,
    website: null,
    whatsapp: null,
    enrichment: { hasSsl: false, siteScore: 40 },
  };

  it("declara ausências explicitamente — é o sinal comercial avaliado", () => {
    const p = montarPrompt(empresa);
    expect(p).toContain("Site: NÃO POSSUI");
    expect(p).toContain("WhatsApp: NÃO POSSUI");
  });

  it("inclui os dados presentes", () => {
    const p = montarPrompt(empresa);
    expect(p).toContain("Padaria São José");
    expect(p).toContain("Caxias do Sul");
    expect(p).toContain("3.2");
  });

  it("omite campos ausentes em vez de mandar null", () => {
    const p = montarPrompt({ name: "ACME" });
    expect(p).not.toContain("null");
    expect(p).not.toContain("undefined");
  });

  it("instrui explicitamente a não inventar dados", () => {
    // Requisito do módulo: nada de informação comercial fabricada.
    expect(montarPrompt(empresa)).toContain("Não invente");
  });
});

function respostaFake(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

describe("OllamaProvider", () => {
  it("declara custo zero — é o motivo de ser o padrão em lote", () => {
    expect(new OllamaProvider().custoCentavos).toBe(0);
  });

  it("envia format json e temperatura zero", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({ response: JSON.stringify(COMPLETA) }),
    );
    const p = new OllamaProvider({ fetchImpl, modelo: "m" });
    await p.analisar({ name: "ACME" });

    const body = JSON.parse(
      (fetchImpl.mock.calls[0][1] as RequestInit).body as string,
    );
    expect(body.format).toBe("json");
    expect(body.stream).toBe(false);
    expect(body.options.temperature).toBe(0);
    expect(body.model).toBe("m");
  });

  it("normaliza a saída do modelo", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({
        response: JSON.stringify({
          ...COMPLETA,
          priority: "HIGH",
          weaknesses: "Sem site",
        }),
      }),
    );
    const p = new OllamaProvider({ fetchImpl });
    const r = await p.analisar({ name: "ACME" });
    expect(r.priority).toBe("alta");
    expect(r.weaknesses).toEqual(["Sem site"]);
  });

  it("erro HTTP vira mensagem que diz o que fazer", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({}, false, 404),
    );
    const p = new OllamaProvider({ fetchImpl, modelo: "inexistente" });
    await expect(p.analisar({ name: "ACME" })).rejects.toThrow(/inexistente/);
  });

  it("JSON inválido é reportado como truncamento, não como crash", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({ response: "{ isso nao e json" }),
    );
    const p = new OllamaProvider({ fetchImpl });
    await expect(p.analisar({ name: "ACME" })).rejects.toThrow(/truncada/);
  });

  it("resposta vazia é reportada", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      respostaFake({ response: "" }),
    );
    const p = new OllamaProvider({ fetchImpl });
    await expect(p.analisar({ name: "ACME" })).rejects.toThrow(/vazia/);
  });
});
