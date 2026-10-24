/**
 * Tipos do conteúdo regional ("Onde atendemos"). Ficam à parte para que os
 * arquivos de cada região do país importem só isto, sem ciclo com o índice.
 */

import type { PerguntaFrequente, ServicoComPaginaId } from "@backend/lib/site";

/** Serviços que as páginas regionais aplicam (o diagnóstico é o CTA). */
export type ServicoRegionalId = Exclude<ServicoComPaginaId, "diagnostico">;

export type Regiao = "Sul" | "Sudeste" | "Centro-Oeste" | "Nordeste" | "Norte";

export const REGIOES: readonly Regiao[] = [
  "Sul",
  "Sudeste",
  "Centro-Oeste",
  "Nordeste",
  "Norte",
];

export interface AplicacaoServico {
  servico: ServicoRegionalId;
  /** Como o serviço resolve uma necessidade DESTA região. */
  texto: string;
}

export interface PaginaRegional {
  h1: string;
  /** `<title>` sem o sufixo (o layout acrescenta " | LeadForge Digital"). */
  titulo: string;
  descricao: string;
  /** Uma linha para os cards de listagem. */
  resumo: string;
  intro: readonly string[];
  contexto: { titulo: string; paragrafos: readonly string[] };
  aplicacoes: readonly AplicacaoServico[];
  /**
   * Como o atendimento acontece para quem está nesta região. Ausente = o
   * texto padrão do template (a distância, a partir de Caxias do Sul).
   */
  atendimento?: string;
  perguntas: readonly PerguntaFrequente[];
}

export interface CidadeAtendida extends PaginaRegional {
  slug: string;
  nome: string;
  /** "da cidade de São Paulo" — ausente = "de {nome}". */
  deNome?: string;
  /** A cidade da base da empresa. */
  base?: true;
}

export interface EstadoAtendido extends PaginaRegional {
  /** Segmento da URL, minúsculo. */
  uf: string;
  sigla: string;
  nome: string;
  /** "do Rio Grande do Sul", "de São Paulo"... */
  deNome: string;
  regiao: Regiao;
  cidades: readonly CidadeAtendida[];
}

/** Nome com a preposição certa, para títulos ("empresas de Farroupilha"). */
export function deNomeCidade(cidade: CidadeAtendida): string {
  return cidade.deNome ?? `de ${cidade.nome}`;
}
