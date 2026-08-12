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

/** Identidade do produto. */
export const PLATAFORMA = {
  /** Nome comercial do produto (família Operations/Growth/Presence). */
  nome: "LeadForge Flow",
  /** Frase curta de posicionamento. */
  tagline: "WhatsApp + IA + CRM em uma só plataforma",
  /** Dias de teste grátis (conforme campanha). */
  trialDias: 7,
  /**
   * WhatsApp de vendas (formato wa.me: 55 + DDD + 9 dígitos).
   * Número oficial: (54) 99448-0488. É a fonte única — src/lib/site.ts deriva
   * daqui o telefone do JSON-LD e o formato de exibição.
   */
  whatsapp: "5554994480488",
  /** Mensagem padrão ao abrir o WhatsApp a partir da página. */
  whatsappMensagem:
    "Olá! Quero saber mais sobre a plataforma de WhatsApp com IA e CRM da LeadForge.",
  /**
   * Arte da plataforma (banner/imagem em /public). Enquanto vazio, o site
   * mostra um espaço reservado (placeholder). Para publicar a arte, coloque
   * o arquivo em /public e preencha o caminho aqui (ex.: "/imgs/arte-whatsapp.png").
   * Proporção sugerida: 4:5 (ex.: 1080×1350).
   */
  arteUrl: "/imgs/arte-whatsapp-ia.webp" as string,
  /**
   * URL de embed do vídeo de demonstração (60-90s), ex.:
   * "https://www.youtube.com/embed/{ID}" ou "https://player.vimeo.com/video/{ID}".
   * Enquanto vazio, o botão "Ver demonstração" mostra um espaço reservado
   * em vez de tentar embutir uma URL inválida.
   */
  videoDemoUrl: "" as string,
} as const;

/** Tipos de ferramenta (chave → ícone resolvido no componente). */
export type FerramentaKey =
  | "whatsapp"
  | "ia"
  | "conversoes"
  | "redes"
  | "produtos"
  | "tarefas"
  | "funil"
  | "contatos";

export const FERRAMENTA_LABELS: Record<FerramentaKey, string> = {
  whatsapp: "WhatsApp integrado",
  ia: "Agente de IA",
  conversoes: "Gestão de conversões",
  redes: "Gestão de redes sociais",
  produtos: "Catálogo de produtos",
  tarefas: "Tarefas e equipe",
  funil: "Funil de vendas",
  contatos: "Contatos e CRM",
};

export interface PlanoModulo {
  label: string;
  preco: number;
}

export interface Plano {
  id: string;
  nome: string;
  /** Para quem o plano é ideal (1 linha). */
  tagline: string;
  /** Destaque visual (plano recomendado). */
  destaque?: boolean;
  /** Selo curto exibido no topo do card (ex.: "Mais completo"). */
  selo?: string;
  /** Selo secundário de economia/upgrade (ex.: comparação com o plano anterior). */
  notaEconomia?: string;
  /** Preço base por usuário/mês (comum a todos). */
  precoUsuario: number;
  /** Módulos inclusos no plano, com preço mensal. */
  modulos: PlanoModulo[];
  /** Ferramentas disponíveis no plano. */
  ferramentas: FerramentaKey[];
  /** Diferenciais de venda (bullets). */
  destaques: string[];
  /** Link de inscrição/checkout (teste grátis). */
  inscricaoUrl: string;
}

/**
 * Preço mensal "a partir de" (1 usuário) = base por usuário + módulos.
 * Usado como âncora de preço nos cards.
 */
export function precoInicial(plano: Plano): number {
  return (
    plano.precoUsuario + plano.modulos.reduce((sum, m) => sum + m.preco, 0)
  );
}

export const PLANOS: Plano[] = [
  {
    id: "operations",
    nome: "LeadForge Operations",
    tagline: "Para organizar o atendimento e o comercial no WhatsApp.",
    precoUsuario: 24,
    modulos: [
      { label: "Gestão de conversões", preco: 24 },
      { label: "Gestão de redes sociais", preco: 12 },
    ],
    ferramentas: [
      "whatsapp",
      "redes",
      "conversoes",
      "produtos",
      "tarefas",
      "funil",
      "contatos",
    ],
    destaques: [
      "WhatsApp, funil de vendas e contatos centralizados",
      "Gestão de redes sociais e de conversões",
      "Tarefas e produtos para organizar a operação",
    ],
    inscricaoUrl:
      "https://crm.leadforgedigital.com.br/enrollment/new?product=LeadForge+Operations",
  },
  {
    id: "growth",
    nome: "LeadForge Growth",
    tagline: "Para escalar vendas com IA atendendo no WhatsApp.",
    precoUsuario: 24,
    modulos: [
      { label: "Agente de IA", preco: 72 },
      { label: "Gestão de conversões", preco: 24 },
    ],
    ferramentas: [
      "whatsapp",
      "ia",
      "conversoes",
      "produtos",
      "tarefas",
      "funil",
      "contatos",
    ],
    destaques: [
      "Agente de IA que responde e qualifica leads sozinho",
      "Gestão de conversões e funil de vendas",
      "Ideal para quem recebe muito contato no WhatsApp",
    ],
    inscricaoUrl:
      "https://crm.leadforgedigital.com.br/enrollment/new?product=LeadForge+Growth",
  },
  {
    id: "presence",
    nome: "LeadForge Presence",
    tagline: "A plataforma completa: IA, redes sociais e CRM juntos.",
    destaque: true,
    selo: "Mais completo",
    notaEconomia: "Tudo incluído por R$ 12 a mais que o Growth",
    precoUsuario: 24,
    modulos: [
      { label: "Agente de IA", preco: 72 },
      { label: "Gestão de conversões", preco: 24 },
      { label: "Gestão de redes sociais", preco: 12 },
    ],
    ferramentas: [
      "whatsapp",
      "ia",
      "conversoes",
      "redes",
      "produtos",
      "tarefas",
      "funil",
      "contatos",
    ],
    destaques: [
      "Agente de IA atendendo no WhatsApp 24h por dia",
      "Redes sociais + conversões + funil completo",
      "Tudo integrado: nada de leads perdidos",
    ],
    inscricaoUrl:
      "https://crm.leadforgedigital.com.br/enrollment/new?product=LeadForge+Presence",
  },
];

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
    | "zap";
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
];

/** Perguntas frequentes (também viram FAQPage Schema.org para GEO/SEO). */
export const FAQ_PLATAFORMA: { question: string; answer: string }[] = [
  {
    question: "O que é a plataforma de WhatsApp com IA e CRM da LeadForge?",
    answer:
      "É a LeadForge Flow, uma plataforma que une WhatsApp, inteligência artificial e CRM em um só lugar. Ela centraliza o atendimento, usa IA para responder e qualificar leads no WhatsApp 24h por dia e organiza tudo em um funil de vendas com relatórios. É indicada para pequenos negócios que querem vender mais e parar de perder oportunidades no WhatsApp.",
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
