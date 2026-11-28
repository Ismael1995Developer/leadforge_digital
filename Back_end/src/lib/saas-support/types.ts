/**
 * Chamados do cliente SaaS (Feature-019.8). Tipos e rótulos puros, sem banco.
 *
 * O cliente registra um pedido; a agência o transforma em Ticket (fila da
 * LeadForge). O status que o cliente vê é derivado do ticket: ele nunca vê
 * notas internas, triagem, valores nem dado de outro cliente.
 */

/** Tentativas de virar ticket antes de o pedido ficar "parado" para a equipe. */
export const MAX_ATTEMPTS = 5;

export const SUPPORT_CATEGORIES = [
  "PROBLEM",
  "BILLING",
  "PLAN",
  "COUPON",
  "OTHER",
] as const;
/** O que o cliente escolhe no formulário (a validação só aceita estas). */
export type ClientSupportCategory = (typeof SUPPORT_CATEGORIES)[number];

/**
 * Feature-063: categorias abertas só pelo sistema, nunca pelo formulário do
 * cliente. `LEGAL_MONITORING` = pedido estruturado do monitoramento SIJ do
 * LegisPro.
 */
export const SYSTEM_SUPPORT_CATEGORIES = ["LEGAL_MONITORING"] as const;
export type SupportCategory =
  | ClientSupportCategory
  | (typeof SYSTEM_SUPPORT_CATEGORIES)[number];

/** Rótulo mostrado ao cliente e à equipe. */
export const SUPPORT_CATEGORY_LABEL: Record<SupportCategory, string> = {
  PROBLEM: "Algo não está funcionando",
  BILLING: "Financeiro e cobranças",
  PLAN: "Planos e valores",
  COUPON: "Descontos e cupons",
  OTHER: "Outro assunto",
  LEGAL_MONITORING: "LegisPro — Monitoramento Jurídico",
};

/**
 * Como a categoria vira o tipo do ticket no espaço da agência (`marketing`).
 * Só tipos que o formulário do espaço já define.
 */
export const SUPPORT_TICKET_TYPE: Record<SupportCategory, string> = {
  PROBLEM: "suporte",
  BILLING: "suporte",
  PLAN: "duvida",
  COUPON: "duvida",
  OTHER: "solicitacao",
  LEGAL_MONITORING: "solicitacao",
};

export type SupportStatusKey =
  | "RECEIVED"
  | "OPEN"
  | "IN_PROGRESS"
  | "WAITING"
  | "RESOLVED"
  | "CANCELLED";

export const SUPPORT_STATUS_LABEL: Record<SupportStatusKey, string> = {
  RECEIVED: "Recebido",
  OPEN: "Em análise",
  IN_PROGRESS: "Em atendimento",
  WAITING: "Aguardando você",
  RESOLVED: "Resolvido",
  CANCELLED: "Cancelado",
};

/** Status do ticket da agência → o que o cliente entende. `null` = sem ticket ainda. */
export function supportStatusOf(ticketStatus: string | null): SupportStatusKey {
  switch (ticketStatus) {
    case null:
      return "RECEIVED";
    case "OPEN":
      return "OPEN";
    case "IN_QUEUE":
    case "IN_PROGRESS":
      return "IN_PROGRESS";
    case "WAITING":
      return "WAITING";
    case "RESOLVED":
    case "CLOSED":
      return "RESOLVED";
    case "CANCELLED":
      return "CANCELLED";
    default:
      return "OPEN";
  }
}

/** O que o cliente recebe de cada pedido. Sem id de ticket, nota nem autor. */
export interface SupportRequestDTO {
  id: string;
  category: SupportCategory;
  subject: string;
  status: SupportStatusKey;
  /** Protocolo do ticket (para citar ao falar com a equipe); nulo até existir. */
  protocol: string | null;
  createdAt: string;
}

export interface SupportRequestDetailDTO extends SupportRequestDTO {
  description: string;
}

/** O que a equipe da agência vê na lista de chamados do SaaS. */
export interface AdminSupportRequestDTO extends SupportRequestDTO {
  organizationId: string;
  organizationName: string;
  /** Código exibível do ticket na fila da agência (ex.: LF-0012). */
  ticketCode: string | null;
  /** Falhou ao virar ticket e precisa de atenção. */
  stuck: boolean;
}
