/**
 * Landing page do LeadForge Flow (`/leadforge-flow`) — fonte ÚNICA do texto.
 *
 * Posicionamento (aprovado pelo dono, 2026-11-07):
 *  - **LeadForge Flow = SaaS independente de CRM e gestão comercial, em
 *    preparação comercial.** Não é a oferta de `/crm-whatsapp-ia` (CRM com
 *    WhatsApp e IA, com planos e valores próprios, que segue como está).
 *  - Free, Plus e Premium existem como estrutura, sem preço.
 *
 * Regras (Feature-016):
 *  - **Sem valor comercial.** Preço, cota, limite, teste grátis e link de
 *    contratação dependem da oferta comercial publicada (Feature-022, D6) e do cadastro público (desligado até a ativação).
 *    O teste `leadforge-flow.test.ts` barra "R$", "grátis", "teste", "dias" e
 *    "checkout" neste arquivo.
 *  - **Disponibilidade por evidência, nunca por nome de módulo.** `Disponível`
 *    exige recurso acessível ao público anunciado. Hoje nenhum é: o cadastro
 *    público está desligado (`SAAS_PUBLIC_SIGNUP`), a cobrança está desligada
 *    (`SAAS_BILLING_MODE=off`), o catálogo é rascunho (`limitsApproved: false`,
 *    D6) e nenhuma tela de cliente SaaS consome `loadEffectiveRights`. Cada
 *    recurso guarda a `evidencia` da classificação; mudou a evidência, muda o
 *    status (e a data `updatedAt`).
 *  - **Sem resultado inventado.** Nada de métrica, depoimento ou "aumente X%".
 *  - **Sem provedor.** A plataforma de apoio nunca é citada.
 *  - **Sem canibalizar `/crm-whatsapp-ia`**: aquela página vende CRM com
 *    WhatsApp e IA; esta apresenta o CRM e a gestão comercial do negócio.
 */

import { CONTATO_VENDAS, SITE_URL } from "@backend/lib/site";

export const FLOW = {
  nome: "LeadForge Flow",
  path: "/leadforge-flow",
  /** Data da última mudança de CONTEÚDO (sitemap `lastmod`), AAAA-MM-DD. */
  updatedAt: "2026-11-07",
  /** Oferta existente da agência (CRM com WhatsApp e IA). Não é esta assinatura. */
  paginaWhatsapp: "/crm-whatsapp-ia",
} as const;

export const FLOW_SEO = {
  /** Até 60 caracteres: o buscador mostra o título inteiro. */
  title: "LeadForge Flow: CRM e gestão comercial para empresas",
  description:
    "LeadForge Flow é a plataforma SaaS de CRM e gestão comercial da LeadForge Digital, em preparação comercial. Solicite uma demonstração.",
  ogTitle: "LeadForge Flow: CRM e gestão comercial | LeadForge Digital",
  ogDescription:
    "Plataforma SaaS de CRM e gestão comercial da LeadForge Digital, em preparação comercial. Solicite uma demonstração do LeadForge Flow.",
  keywords: [
    "LeadForge Flow",
    "CRM e gestão comercial",
    "SaaS de CRM",
    "funil de vendas online",
    "software para organizar vendas",
  ],
} as const;

export const FLOW_BREADCRUMB = [
  { nome: "Início", path: "/" },
  { nome: "LeadForge Flow", path: FLOW.path },
] as const;

export type Disponibilidade = "disponivel" | "em-evolucao" | "planejado";

export const DISPONIBILIDADE: Record<
  Disponibilidade,
  { rotulo: string; explicacao: string }
> = {
  disponivel: {
    rotulo: "Disponível",
    explicacao: "Liberado e acessível ao público a que se destina.",
  },
  "em-evolucao": {
    rotulo: "Em evolução",
    explicacao:
      "Em desenvolvimento ou implementado em parte, ainda sem liberação ao público.",
  },
  planejado: {
    rotulo: "Planejado",
    explicacao:
      "No roteiro do produto, ainda sem implementação; sem data prometida.",
  },
};

/** Hero. */
export const FLOW_HERO = {
  selo: "Plataforma SaaS da LeadForge Digital · em preparação comercial",
  titulo: "Organize contatos, funil de vendas e atendimento em um só lugar",
  subtitulo:
    "O LeadForge Flow é a plataforma SaaS de CRM e gestão comercial que a LeadForge Digital está preparando: contatos, funil de vendas e rotina comercial no mesmo ambiente, para a equipe saber o estado de cada oportunidade.",
  ctaPrincipal: "Solicitar demonstração",
  ctaSecundario: "Conhecer funcionalidades",
  apoio: [
    "Plataforma em preparação comercial, apresentada em demonstração",
    "Demonstração com a sua realidade comercial",
    "Sem compromisso para conhecer",
  ],
} as const;

export interface Problema {
  titulo: string;
  texto: string;
}

export const FLOW_PROBLEMAS: readonly Problema[] = [
  {
    titulo: "Contatos espalhados",
    texto:
      "Planilha, caderno, conversa e memória de cada vendedor. Quando alguém sai ou esquece, a oportunidade some junto.",
  },
  {
    titulo: "Ninguém sabe em que pé está cada venda",
    texto:
      "Sem um funil visível, a conversa de segunda vira surpresa na sexta: quem está esperando proposta, quem sumiu, quem fechou.",
  },
  {
    titulo: "Retorno que depende de lembrar",
    texto:
      "Follow-up esquecido é cliente que compra do concorrente. A rotina comercial precisa de lembrete, não de boa vontade.",
  },
  {
    titulo: "Atendimento sem histórico",
    texto:
      "Cada atendente recomeça do zero porque a conversa anterior ficou no celular de outra pessoa.",
  },
];

export interface Recurso {
  titulo: string;
  texto: string;
  status: Disponibilidade;
  /** Por que este status (auditoria de 2026-11-07). Não é exibido na página. */
  evidencia: string;
  /** Cartão de destaque na grade (ocupa mais espaço). */
  destaque?: boolean;
  /** Chave do ícone (resolvida no componente). */
  icone:
    | "contatos"
    | "funil"
    | "mensagens"
    | "whatsapp"
    | "tarefas"
    | "projetos"
    | "calendario"
    | "relatorios";
}

const SEM_ACESSO =
  "Nenhum cliente SaaS acessa este recurso: cadastro público desligado, cobrança desligada, catálogo em rascunho (D6) e nenhuma tela de cliente SaaS consome os direitos.";

export const FLOW_RECURSOS: readonly Recurso[] = [
  {
    icone: "funil",
    titulo: "Funil de vendas visual",
    texto:
      "Cada oportunidade vira um cartão que anda pelas etapas do seu processo, do primeiro contato ao fechamento, para você ver o que está parado e o que está avançando.",
    status: "em-evolucao",
    evidencia: `Módulo flow.crm (deal, pipeline) no catálogo rascunho e CRM implementado no painel da agência. ${SEM_ACESSO}`,
    destaque: true,
  },
  {
    icone: "contatos",
    titulo: "Contatos e histórico",
    texto:
      "Ficha única de cada cliente ou lead, com o que foi conversado e combinado, acessível a quem atende.",
    status: "em-evolucao",
    evidencia: `Módulo flow.crm (contact) no catálogo rascunho; CRM de contatos existe no painel da agência. ${SEM_ACESSO}`,
  },
  {
    icone: "mensagens",
    titulo: "Modelos de mensagem",
    texto:
      "Respostas prontas para as perguntas de sempre, para a equipe atender rápido e com o mesmo padrão.",
    status: "em-evolucao",
    evidencia: `Módulo flow.templates apenas no catálogo rascunho. ${SEM_ACESSO}`,
  },
  {
    icone: "whatsapp",
    titulo: "Caixa de entrada do WhatsApp",
    texto:
      "Conversas e histórico do WhatsApp no mesmo lugar do CRM, para a conversa não ficar presa no celular de uma pessoa só.",
    status: "em-evolucao",
    evidencia: `Módulo flow.whatsapp no catálogo rascunho e integração existente na agência; a matriz INTERNAL_TEST zera conexões e mensagens. ${SEM_ACESSO}`,
    destaque: true,
  },
  {
    icone: "tarefas",
    titulo: "Tarefas e retornos",
    texto:
      "Lembretes de retorno e atividades ligadas a cada contato, para nenhum follow-up depender de memória.",
    status: "em-evolucao",
    evidencia: `Módulo flow.projetos (task) na matriz INTERNAL_TEST; tarefas existem no painel da agência. ${SEM_ACESSO}`,
  },
  {
    icone: "projetos",
    titulo: "Projetos e acompanhamento",
    texto:
      "Organização de entregas e etapas depois da venda, no mesmo ambiente do relacionamento com o cliente.",
    status: "em-evolucao",
    evidencia:
      "O Client Hub (Feature-014) mostra projetos só a titulares convidados de clientes da agência, não ao público do produto. Sem módulo de projetos liberado.",
  },
  {
    icone: "calendario",
    titulo: "Calendário editorial",
    texto:
      "Planejamento de conteúdo e publicações junto da operação comercial, nos planos que o incluírem.",
    status: "em-evolucao",
    evidencia: `Módulo flow.marketing apenas no catálogo rascunho. ${SEM_ACESSO}`,
    destaque: true,
  },
  {
    icone: "relatorios",
    titulo: "Relatórios do funil",
    texto:
      "Visão consolidada de oportunidades por etapa e por origem, para decidir com dado e não com palpite.",
    status: "planejado",
    evidencia:
      "Só um módulo flow.analytics (summary) na matriz INTERNAL_TEST; nenhum relatório de funil para clientes SaaS. Comunicação conservadora: planejado. Pendência: validar com o dono.",
    destaque: true,
  },
];

export const FLOW_RECURSOS_INTRO =
  "Cada recurso mostra o estágio em que está. Hoje nenhum está liberado ao público: a plataforma está em preparação comercial, e a demonstração mostra o que já existe.";

export interface Canal {
  titulo: string;
  texto: string;
  status: Disponibilidade;
  nota: string;
  evidencia: string;
}

/**
 * WhatsApp, IA e automações — só como a disponibilidade real permite. A oferta
 * de CRM com WhatsApp e IA da agência é outra, em outra página.
 */
export const FLOW_CANAIS: readonly Canal[] = [
  {
    titulo: "WhatsApp",
    texto:
      "Atendimento e histórico no CRM, para a conversa não ficar presa no celular de uma pessoa só.",
    status: "em-evolucao",
    nota: "Ainda não está liberado ao público.",
    evidencia:
      "Integração existe na agência; no SaaS só aparece como módulo do catálogo rascunho, com conexões zeradas na matriz INTERNAL_TEST.",
  },
  {
    titulo: "Inteligência artificial",
    texto:
      "Apoio de IA ao atendimento e ao preenchimento do CRM está no roteiro do produto.",
    status: "planejado",
    nota: "Não faz parte da estrutura inicial de planos.",
    evidencia:
      "A matriz INTERNAL_TEST registra que IA não entra nos pacotes (aiCents: 0).",
  },
  {
    titulo: "Automações",
    texto:
      "Regras que movem contatos entre etapas e disparam lembretes, para reduzir o trabalho repetido.",
    status: "planejado",
    nota: "Entram por etapas, conforme o produto evoluir.",
    evidencia: "A matriz INTERNAL_TEST zera automações (automations: 0).",
  },
];

export const FLOW_CANAIS_INTRO =
  "Preferimos dizer em que estágio cada coisa está a prometer o que ainda não está pronto. É assim que apresentamos o produto na demonstração.";

/** Ponte para a oferta existente da agência, sem misturar as duas assinaturas. */
export const FLOW_OFERTA_ASSOCIADA = {
  texto:
    "Procura uma oferta de CRM com WhatsApp e IA já em operação? A LeadForge tem uma, com planos e valores próprios. É um produto diferente do LeadForge Flow.",
  link: "Ver o CRM com WhatsApp e IA da LeadForge",
} as const;

export interface Passo {
  titulo: string;
  texto: string;
}

export const FLOW_PASSOS: readonly Passo[] = [
  {
    titulo: "Você conta como vende hoje",
    texto:
      "Em uma conversa curta entendemos o seu processo: de onde vêm os contatos, quem atende e como a venda acontece.",
  },
  {
    titulo: "Mostramos o produto no estágio atual",
    texto:
      "A demonstração usa o seu cenário e deixa claro o que o produto já faz e o que ainda está em desenvolvimento.",
  },
  {
    titulo: "Alinhamos expectativas",
    texto:
      "Dizemos o que faz sentido para o seu caso hoje, o que ainda não existe e o que está no roteiro, sem promessa de data.",
  },
  {
    titulo: "Você decide como acompanhar",
    texto:
      "Com o estágio do produto claro, você decide se quer acompanhar o lançamento comercial e ser avisado das novidades.",
  },
];

export interface Publico {
  titulo: string;
  texto: string;
}

export const FLOW_PUBLICO: readonly Publico[] = [
  {
    titulo: "Pequenas empresas com vendas por conversa",
    texto:
      "Negócios em que o contato começa no WhatsApp, no site ou na indicação e a venda é fechada no relacionamento.",
  },
  {
    titulo: "Prestadores de serviço e consultorias",
    texto:
      "Quem trabalha com propostas e retornos e precisa lembrar de cada oportunidade em aberto.",
  },
  {
    titulo: "Equipes comerciais pequenas",
    texto:
      "Dois ou mais vendedores que hoje se perdem entre planilha e conversas e querem um funil comum.",
  },
  {
    titulo: "Quem anuncia e quer saber o que virou venda",
    texto:
      "Empresas que investem em captação e precisam acompanhar o contato até o fechamento.",
  },
];

export interface Plano {
  nome: "Free" | "Plus" | "Premium";
  para: string;
  texto: string;
}

/** Sem valor, cota ou condição comercial: D6 pendente. */
export const FLOW_PLANOS: readonly Plano[] = [
  {
    nome: "Free",
    para: "Para conhecer e organizar o básico",
    texto:
      "A porta de entrada da estrutura de planos, voltada a organizar os primeiros contatos e o funil.",
  },
  {
    nome: "Plus",
    para: "Para equipes que precisam de mais capacidade",
    texto:
      "Amplia a capacidade da operação e reúne mais módulos do produto para a rotina comercial.",
  },
  {
    nome: "Premium",
    para: "Para operações maiores",
    texto:
      "A estrutura mais completa, com a maior capacidade e todos os módulos previstos para o produto.",
  },
];

export const FLOW_PLANOS_NOTA =
  "A estrutura de planos está em definição. Os detalhes de cada plano serão divulgados no lançamento comercial. Hoje o caminho é a demonstração.";

export interface PontoSeguranca {
  titulo: string;
  texto: string;
}

export const FLOW_SEGURANCA: readonly PontoSeguranca[] = [
  {
    titulo: "Cada empresa vê só os próprios dados",
    texto:
      "Os dados são separados por organização, e o acesso depende de login com e-mail verificado.",
  },
  {
    titulo: "Verificação em duas etapas",
    texto:
      "A conta do titular usa verificação em duas etapas para as ações sensíveis da conta.",
  },
  {
    titulo: "Permissões por pessoa",
    texto:
      "O acesso é concedido a quem precisa, e ações importantes deixam registro para consulta.",
  },
  {
    titulo: "Privacidade tratada com a LGPD em vista",
    texto:
      "Coletamos o necessário e explicamos o uso na política de privacidade. Nenhum sistema é imune a falhas, e por isso tratamos segurança como prática contínua.",
  },
];

export const FLOW_FAQ: readonly { pergunta: string; resposta: string }[] = [
  {
    pergunta: "O que é o LeadForge Flow?",
    resposta:
      "É a plataforma SaaS de CRM e gestão comercial da LeadForge Digital, ainda em preparação comercial. Ela foi desenhada para reunir contatos, funil de vendas e rotina comercial em um só lugar, para a equipe saber o estado de cada oportunidade.",
  },
  {
    pergunta: "Para que tipo de empresa o LeadForge Flow serve?",
    resposta:
      "Para pequenas empresas e equipes comerciais pequenas cuja venda acontece por conversa: serviços, consultorias, comércio com atendimento próximo e negócios que captam contatos por anúncio, site ou indicação.",
  },
  {
    pergunta: "Em que estágio está o produto?",
    resposta:
      "O LeadForge Flow está em preparação comercial, e nenhum recurso está liberado ao público ainda. CRM com contatos e funil, modelos de mensagem, WhatsApp, tarefas, projetos e calendário editorial estão em evolução; relatórios, IA e automações estão planejados. A página marca o estágio de cada recurso, e a demonstração mostra o que existe hoje.",
  },
  {
    pergunta: "O LeadForge Flow usa inteligência artificial?",
    resposta:
      "A IA está no roteiro do produto e não faz parte da estrutura inicial de planos. Quem procura IA no WhatsApp agora encontra uma oferta própria da LeadForge, com planos e valores próprios, na página de CRM com WhatsApp e IA.",
  },
  {
    pergunta: "Quanto custa e como funcionam os planos?",
    resposta:
      "A estrutura de planos (Free, Plus e Premium) está em definição e não há valores publicados. Os detalhes serão divulgados no lançamento comercial. Por enquanto você pode solicitar uma demonstração e conversar com a equipe.",
  },
  {
    pergunta: "O LeadForge Flow é o mesmo produto do CRM com WhatsApp e IA?",
    resposta:
      "Não. O LeadForge Flow é uma plataforma SaaS independente de CRM e gestão comercial, em preparação comercial. O CRM com WhatsApp e IA é uma oferta comercial existente da LeadForge, com planos e condições próprios, apresentada em outra página. São assinaturas diferentes.",
  },
  {
    pergunta: "Meus dados ficam separados dos de outras empresas?",
    resposta:
      "Sim. Os dados são separados por organização e o acesso exige login. Detalhes sobre o tratamento de dados estão na política de privacidade.",
  },
  {
    pergunta: "Como funciona a demonstração?",
    resposta:
      "Você informa seus dados no formulário de contato, a equipe retorna e apresenta o produto no estágio em que ele está, com o seu cenário comercial. A demonstração não exige instalação.",
  },
];

export const FLOW_CTA_FINAL = {
  titulo: "Conheça o LeadForge Flow em uma demonstração",
  texto:
    "Conte como a sua empresa vende hoje. Na demonstração mostramos o estágio atual do produto e como funil, contatos e atendimento ficariam organizados.",
  ctaPrincipal: "Solicitar demonstração",
  ctaWhatsapp: "Falar pelo WhatsApp",
} as const;

/** Mensagem de WhatsApp que identifica o interesse no produto. */
export const FLOW_WHATSAPP_MENSAGEM =
  "Olá! Tenho interesse no LeadForge Flow (SaaS de CRM e gestão comercial) e quero solicitar uma demonstração.";

/** Número oficial vem da fonte única (`CONTATO_VENDAS`); nada é duplicado aqui. */
export function flowWhatsappUrl(): string {
  return `https://wa.me/${CONTATO_VENDAS.whatsapp}?text=${encodeURIComponent(
    FLOW_WHATSAPP_MENSAGEM,
  )}`;
}

/**
 * JSON-LD `SoftwareApplication` só com o que é verificável: nome, categoria,
 * plataforma web, editora e URL. Sem `offers`, sem nota, sem número de usuários.
 */
export function flowSoftwareSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: FLOW.nome,
    url: `${SITE_URL}${FLOW.path}`,
    description: FLOW_SEO.description,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    inLanguage: "pt-BR",
    publisher: { "@id": `${SITE_URL}/#organization` },
  };
}

/** Todo texto visível da página, para as travas do teste (evidências ficam de fora). */
export function flowTextos(): string[] {
  return [
    FLOW_SEO.title,
    FLOW_SEO.description,
    FLOW_SEO.ogTitle,
    FLOW_SEO.ogDescription,
    FLOW_HERO.selo,
    FLOW_HERO.titulo,
    FLOW_HERO.subtitulo,
    FLOW_HERO.ctaPrincipal,
    FLOW_HERO.ctaSecundario,
    ...FLOW_HERO.apoio,
    ...FLOW_PROBLEMAS.flatMap((p) => [p.titulo, p.texto]),
    FLOW_RECURSOS_INTRO,
    ...FLOW_RECURSOS.flatMap((r) => [r.titulo, r.texto]),
    FLOW_CANAIS_INTRO,
    ...FLOW_CANAIS.flatMap((c) => [c.titulo, c.texto, c.nota]),
    FLOW_OFERTA_ASSOCIADA.texto,
    FLOW_OFERTA_ASSOCIADA.link,
    ...FLOW_PASSOS.flatMap((p) => [p.titulo, p.texto]),
    ...FLOW_PUBLICO.flatMap((p) => [p.titulo, p.texto]),
    ...FLOW_PLANOS.flatMap((p) => [p.nome, p.para, p.texto]),
    FLOW_PLANOS_NOTA,
    ...FLOW_SEGURANCA.flatMap((s) => [s.titulo, s.texto]),
    ...FLOW_FAQ.flatMap((f) => [f.pergunta, f.resposta]),
    FLOW_CTA_FINAL.titulo,
    FLOW_CTA_FINAL.texto,
    FLOW_CTA_FINAL.ctaPrincipal,
    FLOW_CTA_FINAL.ctaWhatsapp,
    FLOW_WHATSAPP_MENSAGEM,
  ];
}
