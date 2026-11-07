/**
 * Conteúdo da plataforma de WhatsApp + IA + CRM da LeadForge Digital.
 *
 * Fonte ÚNICA de verdade para a section da home e a página de captura
 * (/crm-whatsapp-ia). Trocar nome do produto, preços, planos e links de
 * inscrição aqui reflete em todo o site.
 *
 * Importante: NÃO expor a plataforma de back-end (white-label) — comunicar
 * sempre como produto LeadForge.
 */

import { CONTATO_VENDAS } from "@backend/lib/site";

/** Identidade do produto. */
export const PLATAFORMA = {
  /**
   * Nome desta OFERTA (CRM com WhatsApp e IA, planos Operations/Growth/
   * Presence). Não é "LeadForge Flow": esse nome é do SaaS independente de CRM
   * e gestão comercial (`content/leadforge-flow.ts`, em preparação comercial).
   */
  nome: "CRM com WhatsApp e IA",
  /** Nome completo, para título, dado estruturado e textos de marca. */
  nomeCompleto: "CRM com WhatsApp e IA — LeadForge Digital",
  /** Frase curta de posicionamento. */
  tagline: "WhatsApp + IA + CRM em uma só plataforma",
  /** Dias de teste grátis (conforme campanha). */
  trialDias: 7,
  /**
   * WhatsApp de vendas (formato wa.me: 55 + DDD + 9 dígitos).
   * Número oficial: (54) 99448-0488. A fonte única é `CONTATO_VENDAS`, em
   * Back_end/src/lib/site.ts (o backend também precisa dele); daqui o site
   * apenas lê.
   */
  whatsapp: CONTATO_VENDAS.whatsapp,
  /** Mensagem padrão ao abrir o WhatsApp a partir da página. */
  whatsappMensagem: CONTATO_VENDAS.whatsappMensagem,
  /**
   * Arte da plataforma (banner/imagem em /public). Enquanto vazio, o site
   * mostra um espaço reservado (placeholder). Para publicar a arte, coloque
   * o arquivo em /public e preencha o caminho aqui (ex.: "/imgs/arte-whatsapp.png").
   * Proporção sugerida: 4:5 (ex.: 1080×1350).
   */
  arteUrl: "/imgs/arte-whatsapp-ia.webp" as string,
} as const;

/** Recursos/diferenciais (usados na section da home e na página). */
export interface Recurso {
  /** Chave de ícone (resolvido no componente). */
  icon:
    | "radar"
    | "workflow"
    | "bot"
    | "filetext"
    | "barchart"
    | "messages"
    | "users"
    | "zap"
    | "shield"
    | "megaphone";
  titulo: string;
  descricao: string;
}

export const RECURSOS: Recurso[] = [
  {
    icon: "bot",
    titulo: "IA para atendimento 24h",
    descricao:
      "Um agente de inteligência artificial responde no WhatsApp na hora, tira dúvidas e qualifica o lead a qualquer momento do dia.",
  },
  {
    icon: "filetext",
    titulo: "IA que preenche o CRM",
    descricao:
      "A própria IA registra o contato, organiza as informações e move o lead no funil — menos trabalho manual, mais produtividade.",
  },
  {
    icon: "radar",
    titulo: "Rastreio de origem dos leads",
    descricao:
      "Saiba exatamente de onde vem cada oportunidade (anúncio, site, indicação) e descubra o que realmente traz cliente.",
  },
  {
    icon: "workflow",
    titulo: "Automação entre funis",
    descricao:
      "Leads no lugar certo, na hora certa. Crie regras que movem contatos e disparam ações automaticamente.",
  },
  {
    icon: "barchart",
    titulo: "Relatórios completos",
    descricao:
      "Acompanhe conversas, conversões e desempenho da equipe em painéis claros para tomar decisões baseadas em dados.",
  },
  {
    icon: "messages",
    titulo: "WhatsApp + redes integrados",
    descricao:
      "Centralize o atendimento do WhatsApp e das redes sociais em um só lugar, com histórico e funil de vendas visual.",
  },
  {
    icon: "shield",
    titulo: "API Oficial do WhatsApp",
    descricao:
      "Conexão seguindo a estrutura oficial da Meta para WhatsApp Business, com múltiplos atendentes e histórico centralizado.",
  },
  {
    icon: "users",
    titulo: "Coexistência com seu WhatsApp",
    descricao:
      "Quando disponível, a operação se integra ao WhatsApp Business que sua equipe já usa, sem trocar de número.",
  },
  {
    icon: "megaphone",
    titulo: "Meta Ads conectado ao CRM",
    descricao:
      "A origem de cada lead fica registrada, do anúncio à conversão — mais sinal para otimizar suas campanhas.",
  },
];

/** Perguntas frequentes (também viram FAQPage Schema.org para GEO/SEO). */
export const FAQ_PLATAFORMA: { question: string; answer: string }[] = [
  {
    question: "O que é a plataforma de WhatsApp com IA e CRM da LeadForge?",
    answer:
      "É o CRM com WhatsApp e IA da LeadForge Digital, uma plataforma que une WhatsApp, inteligência artificial e CRM em um só lugar. Ela centraliza o atendimento, usa IA para responder e qualificar leads no WhatsApp 24h por dia e organiza tudo em um funil de vendas com relatórios. É indicada para pequenos negócios que querem vender mais e parar de perder oportunidades no WhatsApp.",
  },
  {
    question: "A inteligência artificial atende meus clientes sozinha?",
    answer:
      "Sim. O agente de IA responde às mensagens no WhatsApp na hora, tira dúvidas, qualifica o lead e ainda preenche o CRM automaticamente. Você assume a conversa quando quiser — a IA trabalha junto com a sua equipe, não no lugar dela.",
  },
  {
    question: "Quanto custa a plataforma?",
    answer:
      "O valor base é de R$24 por usuário ao mês. Cada plano adiciona módulos: o LeadForge Operations começa em R$60/mês, o LeadForge Growth (com Agente de IA) em R$120/mês e o LeadForge Presence (completo) em R$132/mês — valores para 1 usuário. Usuários adicionais custam R$24/mês cada.",
  },
  {
    question: "Existe teste grátis?",
    answer:
      "Sim. Você pode testar a plataforma gratuitamente por 7 dias e organizar o seu negócio antes de decidir, sem compromisso.",
  },
  {
    question: "Preciso instalar algo ou trocar meu número de WhatsApp?",
    answer:
      "Não é preciso instalar programas: a plataforma funciona online, pelo navegador. A conexão é feita com o seu WhatsApp para centralizar o atendimento, sem perder o seu histórico de conversas.",
  },
  {
    question: "Para que tipo de negócio a plataforma é indicada?",
    answer:
      "Para pequenos e médios negócios que atendem pelo WhatsApp — comércio local, clínicas e saúde, estética e beleza, prestadores de serviço, advocacia e pet shops — e que querem organizar o atendimento, automatizar respostas com IA e acompanhar as vendas em um CRM.",
  },
];

/**
 * Objeções que travam a decisão de compra — exibidas acima do FAQ, em
 * formato mais direto (pergunta/resposta curta) do que o FAQ tradicional.
 */
export const OBJECOES_PLATAFORMA: { pergunta: string; resposta: string }[] = [
  {
    pergunta: "Preciso trocar meu número de WhatsApp?",
    resposta:
      "Não. A conexão é feita com o número que você já usa, sem trocar nada.",
  },
  {
    pergunta: "Vou perder meu histórico de conversas?",
    resposta:
      "Não. Seu histórico de conversas é preservado ao conectar o WhatsApp à plataforma.",
  },
  {
    pergunta: "E se eu não souber configurar?",
    resposta:
      "Você não precisa configurar sozinho: onboarding e suporte para colocar a plataforma no ar estão incluídos.",
  },
  {
    pergunta: "Posso cancelar quando quiser?",
    resposta: "Sim. Não há fidelidade — você cancela quando quiser, sem multa.",
  },
  {
    pergunta: "A IA vai responder besteira para meu cliente?",
    resposta:
      "Você treina o tom de voz da IA e pode assumir a conversa a qualquer momento, sem perder o contexto.",
  },
];
