import { describe, it, expect } from "vitest";
import {
  extractNeedsFromOnboarding,
  parseFreeTextCurrency,
} from "./necessidades";

describe("parseFreeTextCurrency — texto livre de orçamento (§12)", () => {
  it("formato mascarado com R$ e centavos", () => {
    expect(parseFreeTextCurrency("R$ 2.000,00")).toBe(2000);
  });

  it("número puro sem formatação — não trata como centavos", () => {
    expect(parseFreeTextCurrency("2000")).toBe(2000);
  });

  it("com separador de milhar e sem centavos", () => {
    expect(parseFreeTextCurrency("2.000")).toBe(2000);
  });

  it("com centavos por vírgula", () => {
    expect(parseFreeTextCurrency("2000,50")).toBe(2000.5);
  });

  it("vazio ou indefinido retorna null", () => {
    expect(parseFreeTextCurrency("")).toBeNull();
    expect(parseFreeTextCurrency(undefined)).toBeNull();
  });

  it("texto sem número retorna null", () => {
    expect(parseFreeTextCurrency("não sei")).toBeNull();
  });
});

describe("extractNeedsFromOnboarding — sinais de necessidade (§12)", () => {
  it("detecta área pelo objetivo do projeto", () => {
    const r = extractNeedsFromOnboarding({
      q17_objetivoProjeto: ["Criar site ou landing page", "Gerar mais leads"],
    });
    expect(r.technicalAreaIds).toEqual(
      expect.arrayContaining(["web", "trafego"]),
    );
    expect(r.signals).toHaveLength(2);
  });

  it("detecta área pelo maior problema relatado", () => {
    const r = extractNeedsFromOnboarding({
      q18_maiorProblema: ["Falta de criativos"],
    });
    expect(r.technicalAreaIds).toEqual(["design"]);
  });

  it("regras binárias: sem site, sem CRM, sem logotipo", () => {
    const r = extractNeedsFromOnboarding({
      q30_possuiSite: "Não",
      q35_usaCRM: "Não",
      q19_possuiLogotipo: "Não",
    });
    expect(r.technicalAreaIds.sort()).toEqual(
      ["automacao", "design", "web"].sort(),
    );
  });

  it("resposta 'Sim' não gera sinal nenhum", () => {
    const r = extractNeedsFromOnboarding({
      q30_possuiSite: "Sim",
      q35_usaCRM: "Sim",
    });
    expect(r.technicalAreaIds).toHaveLength(0);
  });

  it("não duplica área quando múltiplos sinais apontam para a mesma", () => {
    const r = extractNeedsFromOnboarding({
      q17_objetivoProjeto: ["Criar site ou landing page"],
      q18_maiorProblema: ["Site ou landing page ruim"],
      q30_possuiSite: "Não",
    });
    expect(r.technicalAreaIds).toEqual(["web"]);
    expect(r.signals).toHaveLength(3); // sinais individuais preservados
  });

  it("extrai o orçamento junto com as necessidades", () => {
    const r = extractNeedsFromOnboarding({
      q17_objetivoProjeto: ["Gerar mais leads"],
      q72_orcamentoMensal: "R$ 1.500,00",
    });
    expect(r.budgetMonthly).toBe(1500);
  });

  it("sem nenhuma resposta relevante, retorna vazio sem erro", () => {
    const r = extractNeedsFromOnboarding({});
    expect(r.technicalAreaIds).toHaveLength(0);
    expect(r.budgetMonthly).toBeNull();
    expect(r.signals).toHaveLength(0);
  });

  it("ignora opção não mapeada (texto livre de 'allowOther')", () => {
    const r = extractNeedsFromOnboarding({
      q17_objetivoProjeto: ["Outro: melhorar cheiro da loja"],
    });
    expect(r.technicalAreaIds).toHaveLength(0);
  });
});
