/**
 * Tipos das páginas de serviço por localidade do Litoral Norte gaúcho
 * (`/servicos/gestor-trafego/capao-da-canoa`, ...). Ficam à parte para que o
 * arquivo de cada localidade importe só isto, sem ciclo com o índice.
 */

import type { AreaServida, PerguntaFrequente } from "@backend/lib/site";

/** Serviços com página por localidade — os ids de `SERVICOS_COM_PAGINA`. */
export type ServicoLocalId = "trafego" | "sites" | "crm";

export interface LocalidadeLitoral {
  /** Segmento da URL. */
  slug: string;
  /** Nome do município. */
  nome: string;
  /** "de Capão da Canoa e Capão Novo" — usado nos textos gerados. */
  deNome: string;
  /** Rótulo curto do selo do hero ("Capão da Canoa e Capão Novo"). */
  rotulo: string;
  /** O que entra em `areaServed`: o município e, se houver, balneários dele. */
  areaServida: readonly AreaServida[];
}

/** Uma fase do ano comercial da localidade e o que o serviço faz nela. */
export interface FaseDoAno {
  fase: string;
  objetivo: string;
  texto: string;
}

export interface ProblemaSolucao {
  problema: string;
  solucao: string;
}

export interface ItemComTexto {
  titulo: string;
  texto: string;
}

export interface PaginaServicoLocal {
  servico: ServicoLocalId;
  localidade: LocalidadeLitoral;
  /** Data da última mudança de CONTEÚDO (sitemap `lastmod`), AAAA-MM-DD. */
  atualizadoEm: string;
  /** `<title>` sem a marca: até 60 caracteres (`tituloDaPagina`). */
  titulo: string;
  /** Meta description: de 70 a 160 caracteres. */
  descricao: string;
  h1: string;
  /** Proposta de valor: o 1º parágrafo responde à busca. */
  hero: readonly string[];
  /** O mercado local, com o que é verificável em fonte pública ampla. */
  contexto: { titulo: string; paragrafos: readonly string[] };
  /** Como o serviço acompanha a temporada e o resto do ano. */
  calendario: { titulo: string; fases: readonly FaseDoAno[] };
  problemas: readonly ProblemaSolucao[];
  beneficios: readonly ItemComTexto[];
  segmentos: readonly ItemComTexto[];
  perguntas: readonly PerguntaFrequente[];
}
