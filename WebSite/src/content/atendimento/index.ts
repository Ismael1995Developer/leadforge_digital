/**
 * Páginas regionais ("Onde atendemos") — conteúdo PRÓPRIO por localidade,
 * um arquivo por região do país (`sul.ts`, `sudeste.ts`, ...).
 *
 * Regras de redação (valem para qualquer localidade nova):
 * - cada página fala do atendimento NAQUELE local ("atendimento personalizado
 *   em Salvador"): título, descrição, selo e corpo não citam a base em Caxias
 *   do Sul nem "a distância" (Feature-034). Caxias aparece só na página de
 *   Caxias e nos dados da empresa (`EMPRESA`), que guardam o endereço real;
 * - nenhuma alegação de presença física fora da base: o endereço não recebe
 *   clientes, e o atendimento é por WhatsApp e videochamada;
 * - contexto local só quando verificável em fonte pública ampla; nada de
 *   estatística, cliente, depoimento, resultado, preço de clique ou
 *   escritório inventado;
 * - trocar o nome da cidade não basta: cada página responde à necessidade de
 *   quem está naquela região (`atendimento.test.ts` reprova texto que só
 *   muda o nome).
 *
 * Só as localidades daqui viram página (`generateStaticParams` +
 * `dynamicParams = false`); qualquer outra URL de `/atendimento` dá 404.
 * Serviço × cidade NÃO é combinado automaticamente.
 */

import type { Metadata } from "next";
import {
  EMPRESA,
  tituloDaPagina,
  type ServicoComPaginaId,
} from "@backend/lib/site";
import { services } from "@website/content/services";
import { CENTRO_OESTE } from "./centro-oeste";
import { NORDESTE } from "./nordeste";
import { NORTE } from "./norte";
import { SUDESTE } from "./sudeste";
import { SUL } from "./sul";
import {
  REGIOES,
  type CidadeAtendida,
  type EstadoAtendido,
  type Regiao,
} from "./tipos";

export * from "./tipos";

export const ATENDIMENTO_PATH = "/atendimento";

export function pathEstado(estado: Pick<EstadoAtendido, "uf">): string {
  return `${ATENDIMENTO_PATH}/${estado.uf}`;
}

export function pathCidade(
  estado: Pick<EstadoAtendido, "uf">,
  cidade: Pick<CidadeAtendida, "slug">,
): string {
  return `${pathEstado(estado)}/${cidade.slug}`;
}

/** Índice "Onde atendemos". */
export const ONDE_ATENDEMOS = {
  h1: "Onde a LeadForge Digital atende",
  titulo: "Onde atendemos: sites, tráfego pago e WhatsApp com IA",
  descricao:
    "Criação de sites, tráfego pago e WhatsApp com IA para empresas de todos os estados e capitais do Brasil, com atendimento personalizado em cada região.",
  intro: [
    "A LeadForge Digital atende empresas de todo o Brasil com atendimento personalizado: as conversas acontecem pelo WhatsApp e por videochamada, e cada entrega é enviada para aprovação antes de ir ao ar. Por isso o atendimento não depende de onde a sua empresa está.",
    "As páginas abaixo, organizadas por região do país, explicam como esse atendimento funciona em cada estado e em cada capital — o que costuma fazer sentido para os negócios de lá e como começar. Se a sua cidade não aparece, a forma de trabalho é a mesma.",
  ],
  perguntas: [
    {
      pergunta: "A LeadForge Digital atende a minha cidade?",
      resposta:
        "Sim. O atendimento é personalizado e acontece por WhatsApp, videochamada e e-mail, então vale para empresas de qualquer cidade do Brasil. As páginas desta seção detalham os estados e as capitais; se a sua cidade não aparece, fale com a equipe do mesmo jeito.",
    },
    {
      pergunta: "Preciso ir até a LeadForge Digital para ser atendido?",
      resposta:
        "Não. O endereço da empresa é a base de operação da equipe e não recebe clientes: reuniões por videochamada, conversas pelo WhatsApp e cada entrega enviada para a sua aprovação.",
    },
    {
      pergunta: "O resultado muda conforme a região?",
      resposta:
        "Não no que depende da equipe. Sites, anúncios no Google e no Instagram e o CRM no WhatsApp são criados e gerenciados on-line em qualquer caso. O que muda é a pesquisa sobre o mercado de cada região, feita no início do trabalho.",
    },
  ],
} as const;

/** Estados com páginas — e, dentro deles, as cidades com página própria. */
export const ESTADOS_ATENDIDOS: readonly EstadoAtendido[] = [
  ...SUL,
  ...SUDESTE,
  ...CENTRO_OESTE,
  ...NORDESTE,
  ...NORTE,
];

/** Estados agrupados por região, na ordem de `REGIOES`. */
export function estadosPorRegiao(): {
  regiao: Regiao;
  estados: EstadoAtendido[];
}[] {
  return REGIOES.map((regiao) => ({
    regiao,
    estados: ESTADOS_ATENDIDOS.filter((e) => e.regiao === regiao),
  }));
}

/**
 * Outras frentes de marketing digital da LeadForge além dos quatro serviços
 * com página — os itens REAIS de `content/services.ts` (os mesmos da home),
 * cada um levando à página comercial que o cobre (mesmo destino dos
 * redirects antigos em `next.config`).
 */
const DESTINO_DA_FRENTE: Readonly<Record<string, ServicoComPaginaId>> = {
  "autoridade-local-360": "trafego",
  "setup-ads": "trafego",
  "gestao-mensal": "trafego",
  "sistemas-apis": "sites",
  "hospedagem-vps": "sites",
  manutencao: "wordpress",
};

export const OUTRAS_FRENTES: readonly {
  slug: string;
  titulo: string;
  descricao: string;
  servico: ServicoComPaginaId;
}[] = [...services.marketing, ...services.desenvolvimento]
  .filter((s) => s.slug in DESTINO_DA_FRENTE)
  .map((s) => ({
    slug: s.slug,
    titulo: s.titulo,
    descricao: s.descricao,
    servico: DESTINO_DA_FRENTE[s.slug]!,
  }));

export function encontrarEstado(uf: string): EstadoAtendido | undefined {
  return ESTADOS_ATENDIDOS.find((estado) => estado.uf === uf);
}

export function encontrarCidade(
  uf: string,
  slug: string,
): { estado: EstadoAtendido; cidade: CidadeAtendida } | undefined {
  const estado = encontrarEstado(uf);
  const cidade = estado?.cidades.find((c) => c.slug === slug);
  return estado && cidade ? { estado, cidade } : undefined;
}

/**
 * Metadata de uma página regional: título e descrição próprios e canonical
 * para a PRÓPRIA URL (mesmo formato das páginas comerciais).
 */
export function metadataRegional(pagina: {
  titulo: string;
  descricao: string;
  path: string;
}): Metadata {
  const tituloCompleto = `${pagina.titulo} | ${EMPRESA.nome}`;
  return {
    title: tituloDaPagina(pagina.titulo),
    description: pagina.descricao,
    alternates: { canonical: pagina.path },
    openGraph: {
      type: "website",
      locale: "pt_BR",
      siteName: EMPRESA.nome,
      url: pagina.path,
      title: tituloCompleto,
      description: pagina.descricao,
      images: ["/og-image.jpg"],
    },
    twitter: { title: tituloCompleto, description: pagina.descricao },
  };
}

/** Todas as URLs regionais existentes, na ordem do índice. */
export function pathsRegionais(): string[] {
  return [
    ATENDIMENTO_PATH,
    ...ESTADOS_ATENDIDOS.flatMap((estado) => [
      pathEstado(estado),
      ...estado.cidades.map((cidade) => pathCidade(estado, cidade)),
    ]),
  ];
}
