import { describe, expect, it } from "vitest";
import { PREMISSAS_EXEMPLO, projetarTrafego } from "./projecao";

describe("projetarTrafego", () => {
  it("encadeia cliques → contatos → vendas → faturamento", () => {
    // 1.500 / 2,50 = 600 cliques; 5% = 30 contatos; 20% = 6 vendas.
    expect(projetarTrafego(PREMISSAS_EXEMPLO)).toEqual({
      cliques: 600,
      contatos: 30,
      vendas: 6,
      faturamento: 3000,
      custoPorContato: 50,
      roas: 2,
    });
  });

  it("arredonda para baixo — estimativa conservadora", () => {
    const p = projetarTrafego({
      investimento: 1000,
      cpc: 3,
      taxaConversao: 7,
      taxaFechamento: 30,
      ticketMedio: 100,
    });
    expect(p.cliques).toBe(333); // 333,3
    expect(p.contatos).toBe(23); // 23,31
    expect(p.vendas).toBe(6); // 6,9
  });

  it("sem CPC ou sem investimento: nada projetado, sem divisão por zero", () => {
    expect(projetarTrafego({ ...PREMISSAS_EXEMPLO, cpc: 0 })).toMatchObject({
      cliques: 0,
      contatos: 0,
      custoPorContato: null,
    });
    expect(
      projetarTrafego({ ...PREMISSAS_EXEMPLO, investimento: 0 }),
    ).toMatchObject({ cliques: 0, roas: null });
  });

  it("entrada inválida não quebra: negativo, NaN e infinito viram 0; % até 100", () => {
    const p = projetarTrafego({
      investimento: Number.NaN,
      cpc: -2,
      taxaConversao: 500,
      taxaFechamento: Number.POSITIVE_INFINITY,
      ticketMedio: -1,
    });
    expect(p).toEqual({
      cliques: 0,
      contatos: 0,
      vendas: 0,
      faturamento: 0,
      custoPorContato: null,
      roas: null,
    });
    const teto = projetarTrafego({ ...PREMISSAS_EXEMPLO, taxaConversao: 500 });
    expect(teto.contatos).toBe(teto.cliques); // 100%, não 500%
  });
});
