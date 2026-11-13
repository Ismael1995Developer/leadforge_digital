import { describe, expect, it } from "vitest";
import {
  parseRouterModels,
  routerPriceCents,
  usdPerTokenToMicroPerMTok,
} from "./router";
import { normalizeTaskInput, parseCadastroProposal } from "./tasks";

describe("roteador: preço", () => {
  it("converte US$ por token em micro-dólar por milhão e recusa preço variável", () => {
    expect(usdPerTokenToMicroPerMTok("0.000003")).toBe(3_000_000);
    expect(usdPerTokenToMicroPerMTok("0")).toBe(0);
    expect(usdPerTokenToMicroPerMTok("-1")).toBeNull();
    expect(usdPerTokenToMicroPerMTok("abc")).toBeNull();
    expect(usdPerTokenToMicroPerMTok(undefined)).toBeNull();
  });

  it("aplica câmbio e margem e arredonda para cima", () => {
    // US$ 3/milhão × R$ 5,50 × 1,30 = R$ 21,45
    expect(
      routerPriceCents(3_000_000, { fxCentsPerUsd: 550, marginPct: 30 }),
    ).toBe(2145);
    expect(routerPriceCents(1, { fxCentsPerUsd: 550, marginPct: 0 })).toBe(1);
    expect(routerPriceCents(0, { fxCentsPerUsd: 550, marginPct: 30 })).toBe(0);
  });

  it("lê a lista do roteador e descarta id inválido e preço variável", () => {
    const models = parseRouterModels({
      data: [
        {
          id: "anthropic/claude-x",
          name: "Claude X",
          context_length: 200000,
          pricing: { prompt: "0.000003", completion: "0.000015" },
        },
        { id: "openrouter/auto", pricing: { prompt: "-1", completion: "-1" } },
        { id: "<script>", pricing: { prompt: "0", completion: "0" } },
      ],
    });
    expect(models).toEqual([
      {
        modelId: "anthropic/claude-x",
        name: "Claude X",
        contextLength: 200000,
        inputMicroUsdPerMTok: 3_000_000,
        outputMicroUsdPerMTok: 15_000_000,
      },
    ]);
    expect(parseRouterModels(null)).toEqual([]);
  });
});

describe("tarefas de IA", () => {
  it("limpa controle e recusa texto vazio ou longo demais", () => {
    expect(normalizeTaskInput("corrigir_texto", "  ola\u0000 mundo ")).toBe(
      "ola mundo",
    );
    expect(() => normalizeTaskInput("corrigir_texto", "")).toThrow();
    expect(() =>
      normalizeTaskInput("preencher_cadastro", "x".repeat(6001)),
    ).toThrow();
    expect(() => normalizeTaskInput("corrigir_texto", 42)).toThrow();
  });

  it("proposta de cadastro aceita JSON cercado de texto e filtra formato", () => {
    expect(
      parseCadastroProposal(
        'Aqui está: {"type":"PF","email":"a@b.co","maritalStatus":"noivo","cpf":"12345678900"} fim',
      ),
    ).toEqual({ type: "PF", email: "a@b.co", cpf: "12345678900" });
    expect(parseCadastroProposal("sem json")).toEqual({});
    expect(parseCadastroProposal("{quebrado")).toEqual({});
  });
});
