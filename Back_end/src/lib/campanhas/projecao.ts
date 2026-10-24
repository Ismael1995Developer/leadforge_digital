/**
 * Projeção de tráfego pago a partir de PREMISSAS informadas por quem simula.
 *
 * Não é previsão nem promessa: não existe aqui nenhum dado de mercado (CPC
 * médio, taxa de conversão de setor ou de cidade). Quem usa informa os
 * números; a conta só mostra o que eles implicam. Os indicadores derivados
 * saem de `computeKpis` — as mesmas definições do painel de campanhas.
 *
 * Arredonda para BAIXO cliques, contatos e vendas: na dúvida, a estimativa
 * fica conservadora (ninguém fecha 0,6 venda).
 */

import { computeKpis, ZERO_METRICS } from "./kpis";

export interface PremissasProjecao {
  /** Investimento mensal em anúncios (R$). */
  investimento: number;
  /** Custo por clique estimado (R$). */
  cpc: number;
  /** % dos cliques que viram contato (formulário, WhatsApp, ligação). */
  taxaConversao: number;
  /** % dos contatos que viram venda. */
  taxaFechamento: number;
  /** Valor médio de cada venda (R$). */
  ticketMedio: number;
}

export interface ProjecaoTrafego {
  cliques: number;
  contatos: number;
  vendas: number;
  faturamento: number;
  /** Investimento ÷ contatos; `null` quando não há contato. */
  custoPorContato: number | null;
  /** Faturamento ÷ investimento; `null` sem investimento. */
  roas: number | null;
}

/**
 * Valores de EXEMPLO para o formulário começar preenchido. Não são médias de
 * mercado — a interface diz isso ao lado dos campos.
 */
export const PREMISSAS_EXEMPLO: PremissasProjecao = {
  investimento: 1500,
  cpc: 2.5,
  taxaConversao: 5,
  taxaFechamento: 20,
  ticketMedio: 500,
};

const TETO_REAIS = 10_000_000;

/** Número utilizável: finito, ≥ 0 e dentro do teto. Entrada inválida vira 0. */
function limpar(valor: number, teto: number): number {
  if (!Number.isFinite(valor) || valor < 0) return 0;
  return Math.min(valor, teto);
}

export function projetarTrafego(premissas: PremissasProjecao): ProjecaoTrafego {
  const investimento = limpar(premissas.investimento, TETO_REAIS);
  const cpc = limpar(premissas.cpc, TETO_REAIS);
  const taxaConversao = limpar(premissas.taxaConversao, 100);
  const taxaFechamento = limpar(premissas.taxaFechamento, 100);
  const ticketMedio = limpar(premissas.ticketMedio, TETO_REAIS);

  const cliques = cpc > 0 ? Math.floor(investimento / cpc) : 0;
  const contatos = Math.floor((cliques * taxaConversao) / 100);
  const vendas = Math.floor((contatos * taxaFechamento) / 100);
  const faturamento = vendas * ticketMedio;

  const kpis = computeKpis({
    ...ZERO_METRICS,
    spend: investimento,
    clicks: cliques,
    conversions: contatos,
    conversionValue: faturamento,
  });

  return {
    cliques,
    contatos,
    vendas,
    faturamento,
    custoPorContato: kpis.cpa,
    roas: kpis.roas,
  };
}
