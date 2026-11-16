/**
 * Páginas de serviço por localidade do Litoral Norte gaúcho — conteúdo
 * PRÓPRIO por serviço × localidade, aninhado no hub do serviço:
 * `/servicos/gestor-trafego/capao-da-canoa`, ... (um arquivo por localidade).
 *
 * Regras de redação (valem para qualquer página nova):
 * - o atendimento é personalizado, por WhatsApp e videochamada, e a página
 *   não cita a base em Caxias do Sul nem "remoto" (Feature-034); também não
 *   alega escritório, unidade ou equipe na cidade;
 * - contexto local só quando verificável em fonte pública ampla; nada de
 *   estatística, cliente, depoimento, resultado, preço ou prazo inventado;
 * - cada página responde à necessidade de quem está NAQUELA localidade
 *   para AQUELE serviço — trocar o nome da cidade não basta
 *   (`litoral-norte.test.ts` reprova texto repetido entre páginas);
 * - balneário que é parte de um município entra na página do município
 *   (Capão Novo em Capão da Canoa), não ganha URL própria.
 *
 * Só as páginas daqui viram rota (`generateStaticParams` +
 * `dynamicParams = false`): qualquer outra cidade sob o hub dá 404.
 */

import type { Metadata } from "next";
import { servicoComPagina } from "@backend/lib/site";
import { metadataRegional } from "@website/content/atendimento";
import {
  CRM_CAPAO_DA_CANOA,
  SITES_CAPAO_DA_CANOA,
  TRAFEGO_CAPAO_DA_CANOA,
} from "./capao-da-canoa";
import { CRM_XANGRI_LA, SITES_XANGRI_LA, TRAFEGO_XANGRI_LA } from "./xangri-la";
import { CRM_TRAMANDAI, SITES_TRAMANDAI, TRAFEGO_TRAMANDAI } from "./tramandai";
import { CRM_IMBE, SITES_IMBE, TRAFEGO_IMBE } from "./imbe";
import { CRM_TORRES, SITES_TORRES, TRAFEGO_TORRES } from "./torres";
import type { PaginaServicoLocal, ServicoLocalId } from "./tipos";

export type {
  LocalidadeLitoral,
  PaginaServicoLocal,
  ServicoLocalId,
} from "./tipos";

/** O que muda de um serviço para outro, igual em todas as localidades. */
export interface ServicoLocalConfig {
  /** Nome em links e títulos de seção ("Criação de sites"). */
  nomeCurto: string;
  /** Título da seção de benefícios. */
  tituloBeneficios: string;
  /** Seção do hub que lista as localidades deste serviço. */
  hub: { titulo: string; texto: string };
  /** Rótulo curto na origem do lead no CRM ("LP Tráfego pago · Torres"). */
  rotuloOrigem: string;
  /** `serviceType` do JSON-LD. */
  serviceType: string;
  /** Mensagem de abertura do WhatsApp, com o local já preenchido. */
  mensagemWhatsapp: (local: string) => string;
  ctaFinal: { titulo: string; texto: (deLocal: string) => string };
  /** Mostra o simulador de projeção de tráfego (só faz sentido em anúncios). */
  projecao: boolean;
}

export const SERVICOS_LOCAIS: Record<ServicoLocalId, ServicoLocalConfig> = {
  trafego: {
    nomeCurto: "Gestão de tráfego pago",
    tituloBeneficios: "O que você ganha com a gestão de tráfego",
    hub: {
      titulo: "Gestão de tráfego no Litoral Norte gaúcho",
      texto:
        "Campanhas planejadas para a temporada de verão e para o resto do ano, com atendimento personalizado.",
    },
    rotuloOrigem: "Tráfego pago",
    serviceType: "Gestão de tráfego pago (Google Ads e Meta Ads)",
    mensagemWhatsapp: (local) =>
      `Olá! Vim pela página de gestão de tráfego pago em ${local} e quero uma proposta de anúncios para o meu negócio.`,
    ctaFinal: {
      titulo: "Planeje os anúncios da próxima temporada",
      texto: (deLocal) =>
        `Conte o que você vende e para quem. A LeadForge monta uma proposta de campanhas para empresas ${deLocal}, com a verba sugerida para cada fase do ano.`,
    },
    projecao: true,
  },
  sites: {
    nomeCurto: "Criação de sites",
    tituloBeneficios: "O que você ganha com um site profissional",
    hub: {
      titulo: "Criação de sites no Litoral Norte gaúcho",
      texto:
        "Sites e landing pages pensados para quem pesquisa antes de viajar e para quem compra na cidade o ano inteiro, com acompanhamento em cada etapa.",
    },
    rotuloOrigem: "Sites",
    serviceType: "Criação de sites e landing pages",
    mensagemWhatsapp: (local) =>
      `Olá! Vim pela página de criação de sites em ${local} e quero um orçamento.`,
    ctaFinal: {
      titulo: "Um site pronto para a próxima temporada",
      texto: (deLocal) =>
        `Conte o que a sua empresa precisa. A LeadForge envia uma proposta de site para negócios ${deLocal}, com escopo e prazo definidos.`,
    },
    projecao: false,
  },
  crm: {
    nomeCurto: "CRM com WhatsApp e IA",
    tituloBeneficios: "O que você ganha com o CRM com WhatsApp e IA",
    hub: {
      titulo: "WhatsApp com IA no Litoral Norte gaúcho",
      texto:
        "Atendimento com inteligência artificial e CRM para empresas que recebem muitas mensagens na temporada, com implantação e suporte incluídos.",
    },
    rotuloOrigem: "WhatsApp com IA",
    serviceType: "Atendimento no WhatsApp com inteligência artificial e CRM",
    mensagemWhatsapp: (local) =>
      `Olá! Vim pela página de WhatsApp com IA em ${local} e quero conhecer o CRM com WhatsApp e IA da LeadForge.`,
    ctaFinal: {
      titulo: "Atenda todo mundo, inclusive no pico do verão",
      texto: (deLocal) =>
        `Veja como o CRM com WhatsApp e IA funcionaria no atendimento de empresas ${deLocal}: a IA responde, qualifica e registra cada contato no CRM.`,
    },
    projecao: false,
  },
};

/** Todas as páginas publicadas, na ordem dos links. */
export const PAGINAS_SERVICO_LOCAL: readonly PaginaServicoLocal[] = [
  TRAFEGO_CAPAO_DA_CANOA,
  SITES_CAPAO_DA_CANOA,
  CRM_CAPAO_DA_CANOA,
  TRAFEGO_XANGRI_LA,
  SITES_XANGRI_LA,
  CRM_XANGRI_LA,
  TRAFEGO_TRAMANDAI,
  SITES_TRAMANDAI,
  CRM_TRAMANDAI,
  TRAFEGO_IMBE,
  SITES_IMBE,
  CRM_IMBE,
  TRAFEGO_TORRES,
  SITES_TORRES,
  CRM_TORRES,
];

/** `/servicos/gestor-trafego/capao-da-canoa` — o hub é a página do serviço. */
export function pathServicoLocal(pagina: PaginaServicoLocal): string {
  return `${servicoComPagina(pagina.servico).path}/${pagina.localidade.slug}`;
}

export function paginasDoServico(
  servico: ServicoLocalId,
): readonly PaginaServicoLocal[] {
  return PAGINAS_SERVICO_LOCAL.filter((p) => p.servico === servico);
}

export function encontrarPaginaServicoLocal(
  servico: ServicoLocalId,
  slug: string,
): PaginaServicoLocal | undefined {
  return PAGINAS_SERVICO_LOCAL.find(
    (p) => p.servico === servico && p.localidade.slug === slug,
  );
}

/** Origem do lead no CRM ("LP Tráfego pago · Capão da Canoa"). */
export function origemDoLead(pagina: PaginaServicoLocal): string {
  return `LP ${SERVICOS_LOCAIS[pagina.servico].rotuloOrigem} · ${pagina.localidade.nome}`;
}

/** Outras páginas: mesmo local, outro serviço; mesmo serviço, outro local. */
export function paginasRelacionadas(pagina: PaginaServicoLocal): {
  mesmoLocal: readonly PaginaServicoLocal[];
  mesmoServico: readonly PaginaServicoLocal[];
} {
  return {
    mesmoLocal: PAGINAS_SERVICO_LOCAL.filter(
      (p) =>
        p.localidade.slug === pagina.localidade.slug &&
        p.servico !== pagina.servico,
    ),
    mesmoServico: PAGINAS_SERVICO_LOCAL.filter(
      (p) =>
        p.servico === pagina.servico &&
        p.localidade.slug !== pagina.localidade.slug,
    ),
  };
}

/** Todas as URLs, na ordem do índice (sitemap e llms.txt). */
export function pathsServicoLocal(): string[] {
  return PAGINAS_SERVICO_LOCAL.map(pathServicoLocal);
}

/**
 * Metadata de uma página de serviço por localidade: a das páginas regionais
 * (título com a marca só quando cabe, canonical da própria URL, Open Graph)
 * mais o cartão grande do Twitter com imagem. O `twitter` da página substitui
 * o do layout, então o cartão e a imagem têm de vir daqui.
 */
export function metadataServicoLocal(pagina: PaginaServicoLocal): Metadata {
  const base = metadataRegional({
    titulo: pagina.titulo,
    descricao: pagina.descricao,
    path: pathServicoLocal(pagina),
  });
  return {
    ...base,
    twitter: {
      ...base.twitter,
      card: "summary_large_image",
      images: ["/og-image.jpg"],
    },
  };
}
