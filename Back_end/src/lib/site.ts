/**
 * Identidade pública da LeadForge Digital — fonte ÚNICA de verdade para NAP
 * (nome, endereço, telefone), perfis sociais e dados estruturados.
 *
 * Existia divergência real entre o JSON-LD do layout, o rodapé e as páginas
 * de políticas: e-mails diferentes, endereços diferentes e o telefone escrito
 * com DDI e DDD trocados ("(55) 54 ...", em vez de "(54) ...").
 * NAP inconsistente derruba SEO local e confunde mecanismos generativos, que
 * cruzam esses dados pra decidir se a entidade é confiável. Tudo que for
 * exibido publicamente ou emitido em JSON-LD deve sair daqui.
 *
 * Produto/planos continuam em WebSite/src/content/plataforma.ts, mas nome do
 * produto e WhatsApp de vendas nascem AQUI (`CONTATO_VENDAS`) e o conteúdo do
 * site os lê — o backend (e-mails do ciclo de vida) precisa deles e não pode
 * importar conteúdo de marketing. Continua uma fonte só.
 */

import type { Metadata } from "next";

/**
 * Nome comercial do produto e WhatsApp de vendas (formato wa.me: 55 + DDD + 9
 * dígitos). Número oficial: (54) 99448-0488. Fonte ÚNICA: o telefone do
 * JSON-LD e o formato de exibição abaixo derivam daqui, e `PLATAFORMA`
 * (conteúdo do site) lê estes valores.
 */
export const CONTATO_VENDAS = {
  /** Nome comercial do produto (família Operations/Growth/Presence). */
  nome: "LeadForge Flow",
  whatsapp: "5554994480488",
  /** Mensagem padrão ao abrir o WhatsApp a partir da página. */
  whatsappMensagem:
    "Olá! Quero saber mais sobre a plataforma de WhatsApp com IA e CRM da LeadForge.",
} as const;

/** Domínio canônico, sem barra final (usado para montar URLs absolutas). */
export const SITE_URL = "https://leadforgedigital.com.br";

/** Monta uma URL absoluta a partir de um path interno ("/servicos" → "https://…/servicos"). */
export function absoluteUrl(path = "/"): string {
  return new URL(path, SITE_URL).toString();
}

/**
 * Dados cadastrais da empresa.
 *
 * Só entram aqui informações verificadas no próprio projeto. Campos que
 * dependem de confirmação comercial ficam explicitamente vazios em vez de
 * receberem um valor inventado.
 */
export const EMPRESA = {
  nome: "LeadForge Digital",
  descricao:
    "Agência de marketing digital especializada em pequenos negócios: tráfego pago, criação de sites, CRM, automação de WhatsApp com IA e SEO local, com atendimento personalizado em todo o Brasil.",
  url: SITE_URL,
  logo: absoluteUrl("/logo-leadforge.png"),
  imagem: absoluteUrl("/og-image.jpg"),

  /**
   * E-mail publicado no site (rodapé, contato e políticas).
   * O site publicava `contato@ismaelcode.dev.br`, herdado do portfólio
   * pessoal, enquanto o cadastro da empresa usava este — confirmado como o
   * correto pelo responsável em 01/08/2026.
   */
  email: "contato@leadforgedigital.com.br",

  /** Telefone no formato E.164 exigido pelo schema.org. */
  telefone: `+${CONTATO_VENDAS.whatsapp.slice(0, 2)}-${CONTATO_VENDAS.whatsapp.slice(2, 4)}-${CONTATO_VENDAS.whatsapp.slice(4, 9)}-${CONTATO_VENDAS.whatsapp.slice(9)}`,
  /** Mesmo número em formato de leitura, para exibir na interface. */
  telefoneExibicao: `(${CONTATO_VENDAS.whatsapp.slice(2, 4)}) ${CONTATO_VENDAS.whatsapp.slice(4, 9)}-${CONTATO_VENDAS.whatsapp.slice(9)}`,
  /** Número no formato aceito pelo wa.me. */
  whatsapp: CONTATO_VENDAS.whatsapp,

  /**
   * Endereço confirmado pelo responsável (logradouro em 01/08/2026; número
   * 237 e ausência de atendimento no local em 05/10/2026). Sem bairro.
   * A empresa não recebe cliente neste endereço — não publicar copy de
   * "atendimento presencial". Horário em `atendimento` é de operação remota.
   * O projeto tinha um segundo endereço conflitante ("Rua Henrique Leonard,
   * 645 — CEP 95020-000"), herdado do portfólio pessoal antigo; foi descartado.
   */
  endereco: {
    rua: "Rua Santo Dalfovo, 237",
    cidade: "Caxias do Sul",
    estado: "RS",
    estadoExtenso: "Rio Grande do Sul",
    cep: "95080-330",
    pais: "BR",
  },

  geo: { latitude: -29.1678, longitude: -51.1794 },

  /** Endereço em uma linha, para exibir na interface (NAP, sem bairro). */
  get enderecoExibicao(): string {
    return `${this.endereco.rua} — CEP ${this.endereco.cep} — ${this.endereco.cidade}, ${this.endereco.estado}`;
  },

  /**
   * Perfis oficiais — sinal de autoridade para busca e para respostas de IA.
   * Maps é URL de busca do endereço confirmado: ainda não há ficha oficial
   * de Google Business Profile para publicar.
   */
  perfis: [
    "https://www.instagram.com/leadforge_digitalbrasil/",
    "https://www.linkedin.com/in/joseismaelcorreia/",
    "https://www.google.com/maps/search/?api=1&query=Rua+Santo+Dalfovo,+237,+Caxias+do+Sul,+RS+95080-330",
  ],

  atendimento: {
    dias: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    abre: "08:00",
    fecha: "18:00",
  },
} as const;

/** Cidade/região atendidas — usadas em metadados e em areaServed. */
export const AREA_ATENDIDA = {
  cidade: EMPRESA.endereco.cidade,
  regiao: "Serra Gaúcha",
  estado: EMPRESA.endereco.estadoExtenso,
  pais: "Brasil",
} as const;

/**
 * Serviços com página própria — fonte única para o índice de serviços e as
 * páginas regionais. Cada entrada é um destino real: nada aqui aponta para
 * página inexistente ou criada só para posicionar palavra-chave.
 */
export const SERVICOS_COM_PAGINA = [
  {
    id: "trafego",
    nome: "Gestão de tráfego pago",
    path: "/servicos/gestor-trafego",
    resumo:
      "Campanhas de Google Ads e Meta Ads criadas, monitoradas e otimizadas para gerar leads qualificados.",
    paraQuem: "Para quem precisa de uma fonte previsível de contatos.",
  },
  {
    id: "sites",
    nome: "Criação de sites e landing pages",
    path: "/servicos/desenvolvimento-moderno",
    resumo:
      "Sites institucionais e landing pages em Next.js e React, com foco em velocidade, SEO técnico e conversão.",
    paraQuem: "Para quem não tem site ou tem um site lento e desatualizado.",
  },
  {
    id: "wordpress",
    nome: "Sites em WordPress",
    path: "/servicos/wordpress",
    resumo:
      "Sites institucionais, blogs e lojas em WordPress, otimizados para o Google e fáceis de atualizar sem depender de código.",
    paraQuem: "Para quem quer autonomia para publicar conteúdo.",
  },
  {
    id: "crm",
    nome: "LeadForge Flow: CRM com IA no WhatsApp",
    path: "/crm-whatsapp-ia",
    resumo:
      "Produto próprio da LeadForge Digital: WhatsApp, inteligência artificial e CRM em uma só plataforma. A IA atende e qualifica os leads e o funil se organiza sozinho.",
    paraQuem: "Para quem perde venda por demorar a responder no WhatsApp.",
  },
  {
    id: "diagnostico",
    nome: "Diagnóstico automático do site",
    path: "/diagnostico",
    resumo:
      "Ferramenta gratuita que analisa o seu site na hora: segurança, velocidade, SEO, adaptação ao celular e canais de contato, com nota de 0 a 100. Não substitui a conversa com a equipe.",
    paraQuem: "Para quem quer saber o que melhorar antes de contratar algo.",
  },
] as const;

export type ServicoComPagina = (typeof SERVICOS_COM_PAGINA)[number];
export type ServicoComPaginaId = ServicoComPagina["id"];

/** Busca por id — os ids são literais, então um id inexistente nem compila. */
export function servicoComPagina(id: ServicoComPaginaId): ServicoComPagina {
  const servico = SERVICOS_COM_PAGINA.find((s) => s.id === id);
  if (!servico) throw new Error(`Serviço sem página: ${id}`);
  return servico;
}

/* -------------------------------------------------------------------------- */
/*                              Dados estruturados                             */
/* -------------------------------------------------------------------------- */

/**
 * @id estáveis: permitem que os schemas das páginas referenciem a organização
 * em vez de repetir (e potencialmente divergir) os dados dela.
 */
export const SCHEMA_IDS = {
  organizacao: `${SITE_URL}/#organization`,
  site: `${SITE_URL}/#website`,
} as const;

/**
 * A organização como entidade local. LocalBusiness é usado (em vez de
 * Organization puro) porque há endereço, telefone e horário de atendimento
 * reais — sem esses dados o tipo não se sustentaria.
 *
 * Tipo ÚNICO de propósito: com `["LocalBusiness", "ProfessionalService"]`
 * ferramentas de auditoria e leitores de IA não reconheciam o LocalBusiness
 * da home, e `ProfessionalService` é desaconselhado pelo próprio schema.org.
 */
export const organizacaoSchema = {
  "@context": "https://schema.org",
  "@type": "LocalBusiness",
  "@id": SCHEMA_IDS.organizacao,
  name: EMPRESA.nome,
  url: EMPRESA.url,
  logo: EMPRESA.logo,
  image: EMPRESA.imagem,
  email: EMPRESA.email,
  telephone: EMPRESA.telefone,
  description: EMPRESA.descricao,
  sameAs: [...EMPRESA.perfis],
  address: {
    "@type": "PostalAddress",
    streetAddress: EMPRESA.endereco.rua,
    addressLocality: EMPRESA.endereco.cidade,
    addressRegion: EMPRESA.endereco.estado,
    postalCode: EMPRESA.endereco.cep,
    addressCountry: EMPRESA.endereco.pais,
  },
  geo: {
    "@type": "GeoCoordinates",
    latitude: EMPRESA.geo.latitude,
    longitude: EMPRESA.geo.longitude,
  },
  areaServed: [
    { "@type": "City", name: AREA_ATENDIDA.cidade },
    { "@type": "State", name: AREA_ATENDIDA.estado },
    { "@type": "Country", name: AREA_ATENDIDA.pais },
  ],
  openingHoursSpecification: [
    {
      "@type": "OpeningHoursSpecification",
      dayOfWeek: [...EMPRESA.atendimento.dias],
      opens: EMPRESA.atendimento.abre,
      closes: EMPRESA.atendimento.fecha,
    },
  ],
  knowsAbout: [
    "Marketing Digital",
    "Tráfego Pago",
    "Google Ads",
    "Meta Ads",
    "SEO Local",
    "Criação de Sites",
    "CRM",
    "Automação de WhatsApp",
    "Inteligência Artificial para Atendimento",
    "Automação de Processos",
  ],
} as const;

/** O site como entidade, ligado à organização que o publica. */
export const websiteSchema = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": SCHEMA_IDS.site,
  url: EMPRESA.url,
  name: EMPRESA.nome,
  description: EMPRESA.descricao,
  inLanguage: "pt-BR",
  publisher: { "@id": SCHEMA_IDS.organizacao },
} as const;

/* -------------------------------------------------------------------------- */
/*                          Construtores por página                            */
/* -------------------------------------------------------------------------- */

/** Quanto do `<title>` o buscador exibe: acima disso o título sai cortado. */
export const TITULO_MAX = 60;

/** Sufixo da marca que o template do layout raiz acrescenta ao título. */
export const SUFIXO_MARCA_TITULO = ` | ${EMPRESA.nome}`;

/**
 * `<title>` de uma página a partir do nome dela. A marca entra (pelo template
 * do layout) só quando cabe nos 60 caracteres que o buscador mostra; senão o
 * nome sai sozinho, porque com a marca o corte comeria o próprio assunto. O
 * Google já exibe o nome do site acima do resultado, a partir do WebSite do
 * dado estruturado. Nome que passa de 60 sozinho continua cortado: aí o
 * conserto é encurtar o texto.
 */
export function tituloDaPagina(nome: string): NonNullable<Metadata["title"]> {
  return nome.length + SUFIXO_MARCA_TITULO.length <= TITULO_MAX
    ? nome
    : { absolute: nome };
}

export interface Breadcrumb {
  nome: string;
  /** Path interno, ex.: "/servicos/gestor-trafego". */
  path: string;
}

/**
 * BreadcrumbList a partir da trilha da página. O Google usa isso pra exibir a
 * hierarquia no lugar da URL crua no resultado de busca.
 */
export function breadcrumbSchema(trilha: readonly Breadcrumb[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trilha.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.nome,
      item: absoluteUrl(item.path),
    })),
  };
}

/**
 * Uma área em `areaServed` (schema.org). `Place` é para localidade que não é
 * município — um balneário dentro de outra cidade (ex.: Capão Novo, em Capão
 * da Canoa) não vira `City`.
 */
export interface AreaServida {
  "@type": "City" | "State" | "Country" | "Place";
  name: string;
}

/**
 * Service prestado pela organização. `serviceType` deve descrever o serviço
 * como alguém o buscaria — é o que conecta a página à intenção de busca.
 */
export function servicoSchema(params: {
  nome: string;
  descricao: string;
  path: string;
  serviceType: string;
  /** Itens realmente entregues, exibidos na página. */
  inclui?: readonly string[];
  /**
   * Onde ESTE serviço é prestado (páginas regionais). Ausente = a área da
   * base da empresa. O endereço da organização continua sendo o de Caxias do
   * Sul — atender outra região não é ter presença física nela.
   */
  areaServed?: readonly AreaServida[];
}) {
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: params.nome,
    description: params.descricao,
    url: absoluteUrl(params.path),
    serviceType: params.serviceType,
    provider: { "@id": SCHEMA_IDS.organizacao },
    areaServed: params.areaServed
      ? [...params.areaServed]
      : [
          { "@type": "City", name: AREA_ATENDIDA.cidade },
          { "@type": "State", name: AREA_ATENDIDA.estado },
          { "@type": "Country", name: AREA_ATENDIDA.pais },
        ],
    ...(params.inclui?.length
      ? {
          hasOfferCatalog: {
            "@type": "OfferCatalog",
            name: `O que está incluído — ${params.nome}`,
            itemListElement: params.inclui.map((item) => ({
              "@type": "Offer",
              itemOffered: { "@type": "Service", name: item },
            })),
          },
        }
      : {}),
  };
}

export interface PerguntaFrequente {
  pergunta: string;
  resposta: string;
}

/**
 * FAQPage. Só deve ser emitido quando as perguntas e respostas estão de fato
 * visíveis na página — schema de FAQ oculto é violação de diretriz do Google.
 */
export function faqSchema(perguntas: readonly PerguntaFrequente[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: perguntas.map((item) => ({
      "@type": "Question",
      name: item.pergunta,
      acceptedAnswer: { "@type": "Answer", text: item.resposta },
    })),
  };
}
