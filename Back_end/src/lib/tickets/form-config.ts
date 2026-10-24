/**
 * Configuração do formulário de abertura de Ticket — POR ESPAÇO.
 *
 * O MESMO formulário/fluxo é reutilizado por todos os espaços (MyFamily,
 * LeadForge Digital, Ultratech). O que muda por espaço é apenas a CONFIG:
 * logo/cor do e-mail (marca), tipos de chamado, categorias ("onde é"), quais
 * campos aparecem, prefixo do código e para quem vai o aviso interno.
 *
 * Este módulo é seguro para client e server (sem dependências de runtime):
 * a página pública lê a config pelo slug do espaço na URL e o e-mail/branding
 * derivam daqui.
 */

import type { SpaceId } from "@backend/lib/spaces/config";

/** Uma opção de seletor (tipo de chamado ou categoria). */
export interface TicketOption {
  value: string;
  label: string;
  /** Texto auxiliar curto exibido abaixo do rótulo (opcional). */
  hint?: string;
}

/** Identidade visual usada no formulário público e no e-mail (valores HEX). */
export interface TicketBrand {
  /** Nome exibido no cabeçalho/e-mail. */
  name: string;
  /** Subtítulo curto (ex.: "Suporte & Chamados"). */
  tagline: string;
  /** Caminho do logo em /public (ex.: "/logo-leadforge.png"). Vazio = badge de
   *  texto com a inicial. Trocar aqui para plotar o logo do espaço. */
  logoUrl?: string;
  /** Logo parceiro do cliente vinculado ao projeto do chamado. Transitório:
   *  resolvido no servidor, nunca configurado pelo portal público. */
  partnerLogoUrl?: string;
  /** Letra do badge quando não há logo. */
  initial: string;
  /** Cor base (início do gradiente) em HEX — usada no e-mail e no cabeçalho. */
  color: string;
  /** Cor final do gradiente em HEX. */
  colorTo: string;
  /** Token de cor Tailwind para a UI (classes literais, JIT-safe). */
  accent: "emerald" | "orange" | "cyan";
}

export interface TicketFormConfig {
  /** Liga/desliga a abertura pública e a aba do painel para o espaço. */
  enabled: boolean;
  /** Restringe a abertura a um e-mail já associado a um Client ATIVO
   *  (diretamente ou por CrmContact) no mesmo tenant/space. O vínculo é
   *  resolvido somente no servidor; o portal nunca recebe a lista. */
  requireRegisteredClient: boolean;
  /** Prefixo do código do chamado (ex.: "MF" → MF-0001). */
  codePrefix: string;
  brand: TicketBrand;
  /** Título e instrução exibidos no topo do formulário. */
  intro: {
    title: string;
    subtitle: string;
  };
  /** Tipos de chamado (1º seletor). */
  types: TicketOption[];
  /** Categorias / "onde é o problema" (site B2B, computador, impressora…). */
  categories: TicketOption[];
  /** Mostra o bloco de endereço (CEP + cidade/estado). */
  showAddress: boolean;
  /** Mostra o select "Projeto relacionado (opcional)" com os projetos que o
   *  admin liberou no portal e estão em Beta ou garantia válida. */
  showProjectSelection?: boolean;
  /** Mostra o campo de prazo desejado. */
  showDesiredDate: boolean;
  /** Texto do aviso de prioridade ("urgente é sugestivo"). */
  priorityNote: string;
  /** E-mails que recebem o aviso de novo chamado (triagem). Vazio = cai no
   *  endereço remetente configurado no SMTP. */
  notifyEmails: string[];
  /** Contato de suporte exibido no rodapé do e-mail/sucesso. */
  supportContact?: string;
}

const PRIORITY_NOTE =
  'Você pode marcar como "Urgente", mas a prioridade final é definida pela nossa triagem — então use com bom senso. 🙂';

/**
 * Configs por espaço. Todos os Spaces operacionais do tenant `leadforge`
 * reutilizam o mesmo fluxo; `space` continua sendo a fronteira de dados.
 */
export const TICKET_FORMS: Record<SpaceId, TicketFormConfig> = {
  // -------------------------------------------------------------------------
  // MyFamily — suporte interno de TI/Sistemas (1º release)
  // -------------------------------------------------------------------------
  myfamily: {
    enabled: true,
    requireRegisteredClient: false,
    codePrefix: "MF",
    brand: {
      name: "MyFamily",
      tagline: "Suporte & Chamados de TI",
      logoUrl: "", // trocar por "/logo-myfamily.png" quando tiver o arquivo
      initial: "M",
      color: "#10b981", // emerald-500 (paleta do espaço myfamily)
      colorTo: "#34d399", // emerald-400
      accent: "emerald",
    },
    intro: {
      title: "Abrir um chamado",
      subtitle:
        "Conte rapidamente o que está acontecendo. Quanto mais claro, mais rápido a gente resolve.",
    },
    types: [
      { value: "suporte", label: "Suporte / Ajuda", hint: "Algo não funciona" },
      {
        value: "incidente",
        label: "Incidente / Erro",
        hint: "Parou de funcionar",
      },
      {
        value: "solicitacao",
        label: "Solicitação",
        hint: "Preciso de algo novo",
      },
      { value: "duvida", label: "Dúvida", hint: "Como faço para…" },
      { value: "melhoria", label: "Melhoria / Sugestão" },
    ],
    categories: [
      { value: "site_b2b", label: "Site B2B" },
      { value: "site_b2c", label: "Site B2C" },
      { value: "computador", label: "Computadores" },
      { value: "rede_internet", label: "Rede e Internet" },
      // Acrescentadas nesta rodada. Valores NOVOS, nunca renomeando os
      // antigos: `category` é string livre já gravada em tickets existentes,
      // e trocar um valor quebraria o histórico e os relatórios por área.
      { value: "acessos", label: "Acessos" },
      { value: "impressora", label: "Impressoras" },
      { value: "sistema", label: "Sistemas" },
      { value: "email", label: "E-mail" },
      { value: "telefonia", label: "Telefonia" },
      { value: "infraestrutura", label: "Infraestrutura" },
      { value: "outro", label: "Outro" },
    ],
    // Endereço não é pedido no portal: quando uma visita precisar dele, é
    // coletado na triagem. As colunas continuam no banco para o histórico.
    showAddress: false,
    showProjectSelection: true,
    showDesiredDate: true,
    priorityNote: PRIORITY_NOTE,
    // Aviso automático de novo chamado para a caixa da equipe (reply-to vai
    // para o solicitante, então dá pra responder direto do e-mail).
    notifyEmails: ["contato@ismaelcode.dev.br"],
    supportContact: "contato@ismaelcode.dev.br",
  },

  // -------------------------------------------------------------------------
  // LeadForge Digital — chamados de marketing/desenvolvimento (habilitar depois)
  // -------------------------------------------------------------------------
  marketing: {
    enabled: true,
    requireRegisteredClient: true,
    codePrefix: "LF",
    brand: {
      name: "LeadForge Digital",
      tagline: "Atendimento & Solicitações",
      logoUrl: "/logo-leadforge.png",
      initial: "L",
      color: "#f97316", // orange-500
      colorTo: "#fb923c", // orange-400
      accent: "orange",
    },
    intro: {
      title: "Abrir uma solicitação",
      subtitle: "Conte o que você precisa e retornamos rapidamente.",
    },
    types: [
      { value: "suporte", label: "Suporte" },
      { value: "solicitacao", label: "Nova solicitação" },
      { value: "trafego", label: "Tráfego / Campanhas" },
      { value: "site", label: "Site / Desenvolvimento" },
      { value: "duvida", label: "Dúvida" },
    ],
    categories: [
      { value: "site", label: "Site" },
      { value: "trafego", label: "Tráfego pago" },
      { value: "social", label: "Redes sociais" },
      { value: "automacao", label: "Automação" },
      { value: "outro", label: "Outro" },
    ],
    showAddress: false,
    showDesiredDate: true,
    priorityNote: PRIORITY_NOTE,
    notifyEmails: [],
    supportContact: "contato@ismaelcode.dev.br",
  },

  // -------------------------------------------------------------------------
  // Ultratech Sistemas — chamados de energia solar / eng. elétrica (depois)
  // -------------------------------------------------------------------------
  solar: {
    enabled: true,
    requireRegisteredClient: false,
    codePrefix: "UT",
    brand: {
      name: "Ultratech Sistemas",
      tagline: "Atendimento Técnico",
      logoUrl: "",
      initial: "U",
      color: "#06b6d4", // cyan-500
      colorTo: "#22d3ee", // cyan-400
      accent: "cyan",
    },
    intro: {
      title: "Abrir um chamado técnico",
      subtitle: "Descreva o que está acontecendo com o seu sistema.",
    },
    types: [
      { value: "suporte", label: "Suporte técnico" },
      { value: "manutencao", label: "Manutenção" },
      { value: "vistoria", label: "Vistoria" },
      { value: "duvida", label: "Dúvida" },
    ],
    categories: [
      { value: "geracao", label: "Geração / Produção" },
      { value: "inversor", label: "Inversor" },
      { value: "monitoramento", label: "Monitoramento" },
      { value: "eletrica", label: "Instalação elétrica" },
      { value: "outro", label: "Outro" },
    ],
    showAddress: true,
    showDesiredDate: true,
    priorityNote: PRIORITY_NOTE,
    notifyEmails: [],
    supportContact: "contato@ismaelcode.dev.br",
  },

  // -------------------------------------------------------------------------
  // Particular — sem chamados (espaço pessoal, sem cliente externo)
  // -------------------------------------------------------------------------
  particular: {
    enabled: false,
    requireRegisteredClient: false,
    codePrefix: "PT",
    brand: {
      name: "Particular",
      tagline: "Finanças e organização pessoal",
      logoUrl: "",
      initial: "P",
      color: "#8b5cf6", // violet-500
      colorTo: "#a78bfa", // violet-400
      accent: "orange",
    },
    intro: {
      title: "Abrir um chamado",
      subtitle: "",
    },
    types: [],
    categories: [],
    showAddress: false,
    showDesiredDate: false,
    priorityNote: PRIORITY_NOTE,
    notifyEmails: [],
  },
};

/** Config do espaço, ou null se o slug for inválido. */
export function getTicketForm(space: unknown): TicketFormConfig | null {
  if (typeof space !== "string") return null;
  const cfg = (TICKET_FORMS as Record<string, TicketFormConfig>)[space];
  return cfg ?? null;
}

/** Rótulo legível de um valor de tipo/categoria (fallback: o próprio valor). */
export function labelOf(
  options: TicketOption[],
  value?: string | null,
): string {
  if (!value) return "—";
  return options.find((o) => o.value === value)?.label ?? value;
}
