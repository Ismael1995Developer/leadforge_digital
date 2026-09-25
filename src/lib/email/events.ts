/**
 * Registry tipado dos eventos de e-mail configuráveis por Space.
 *
 * Só chaves daqui entram em `SpaceEmailEventConfig` / recipients.
 * Metadata de UI e política de CC/remetente (Etapa 4B) vivem aqui.
 */

import {
  EMAIL_SENDER_PROFILE_LABELS,
  type EmailSenderProfile,
} from "./sender-profile";

export const EMAIL_EVENT_KEYS = [
  "ticket.opened",
  "ticket.queue_entered",
  "ticket.execution_started",
  "ticket.approval_requested",
  "ticket.approval_requester_copy",
  "ticket.approval_escalated",
  "ticket.decision_approved",
  "ticket.decision_rejected",
  "ticket.decision_deferred",
  "ticket.priority_changed",
  /** Só sino hoje — e-mail fica para decisão futura. */
  "ticket.sla_at_risk",
  "ticket.sla_breached",
  /** Reservados até 2D / automações novas — sem consumidor. */
  "ticket.completed",
  "ticket.client_response",
  /** Comerciais — Etapa 7 (envios reais já existentes). */
  "proposal.sent",
  "contract.sent",
  "billing.charge_issued",
  "crm.deal_manual",
  /** Cliente — 1ª ativação comercial (LEAD|NEGOTIATION → ACTIVE). */
  "client.welcome",
] as const;

export type EmailEventKey = (typeof EMAIL_EVENT_KEYS)[number];

export type EmailEventStatus = "AVAILABLE" | "RESERVED";

/** SAFE_CC = pode receber cópia; NO_CC = nunca (token/RESERVED). */
export type EmailCcClass = "SAFE_CC" | "NO_CC";

export type EmailEventModule =
  | "tickets"
  | "propostas"
  | "contratos"
  | "cobranca"
  | "crm"
  | "clientes";

export interface EmailEventMeta {
  status: EmailEventStatus;
  module: EmailEventModule;
  group: string;
  label: string;
  description: string;
  /** Quem é o TO pela regra de negócio atual (documentação; o resolver não decide TO). */
  toRole: string;
  /** Texto informativo do destinatário principal na UI. */
  toDescription: string;
  /**
   * Texto informativo do Reply-To (não altera o sender).
   * `ticket.opened` = Solicitante — preservar.
   */
  replyToDescription?: string;
  /** Só RESERVED — explica por que não é editável. */
  reservedNote?: string;
  /** Perfil de From (aliases) — aplicado via sender.ts. */
  defaultSenderProfile: EmailSenderProfile;
  /** Política de cópia: SAFE_CC ou NO_CC. */
  ccClass: EmailCcClass;
  /** Motivo quando `ccClass === "NO_CC"` e AVAILABLE. */
  ccBlockedNote?: string;
  /** Preview/template liberados: ticket.opened + billing + client.welcome. */
  previewSupported?: boolean;
}

export const EMAIL_EVENTS: Record<EmailEventKey, EmailEventMeta> = {
  "ticket.opened": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Abertura da OS",
    description:
      "Aviso à equipe quando uma OS é criada. O solicitante aparece só como Reply-To.",
    toRole: "equipe",
    toDescription: "Equipe configurada para abertura da OS",
    replyToDescription: "Solicitante",
    defaultSenderProfile: "SUPPORT",
    ccClass: "SAFE_CC",
    previewSupported: true,
  },
  "ticket.queue_entered": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Entrada na fila",
    description:
      "Avisa o solicitante que o chamado entrou na fila de atendimento.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "ticket.execution_started": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Início do atendimento",
    description: "Avisa o solicitante quando o atendimento começa.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "ticket.approval_requested": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Aprovação necessária",
    description: "Pedido de autorização enviado ao aprovador.",
    toRole: "aprovador",
    toDescription: "Aprovador configurado / escolhido na triagem",
    defaultSenderProfile: "SUPPORT",
    ccClass: "NO_CC",
    ccBlockedNote:
      "CC não aplicado: o e-mail contém link/token de aprovação destinado só ao aprovador.",
  },
  "ticket.approval_requester_copy": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Cópia ao solicitante (aprovação)",
    description:
      "Cópia ao solicitante quando o pedido de aprovação foi para outra pessoa.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "ticket.approval_escalated": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Aprovação escalonada",
    description: "Encaminhamento automático ao segundo aprovador.",
    toRole: "aprovador",
    toDescription: "Segundo aprovador",
    defaultSenderProfile: "SUPPORT",
    ccClass: "NO_CC",
    ccBlockedNote:
      "CC não aplicado: o e-mail de escalonamento contém link/token de aprovação destinado só ao segundo aprovador.",
  },
  "ticket.decision_approved": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Aprovação concedida",
    description: "Informa o solicitante que a autorização foi concedida.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "ticket.decision_rejected": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Aprovação rejeitada",
    description: "Informa o solicitante que a autorização foi rejeitada.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "ticket.decision_deferred": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Aprovação adiada",
    description: "Informa o solicitante que a autorização foi adiada.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "ticket.priority_changed": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Prioridade alterada",
    description:
      "Avisa o solicitante quando a classe de SLA muda (urgente ↔ padrão).",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "ticket.sla_at_risk": {
    status: "RESERVED",
    module: "tickets",
    group: "Tickets / OS",
    label: "SLA em risco",
    description: "Alerta de prazo de início em risco.",
    toRole: "equipe",
    toDescription: "Equipe (sino interno)",
    reservedNote: "Somente notificação interna atualmente",
    defaultSenderProfile: "SUPPORT",
    ccClass: "NO_CC",
  },
  "ticket.sla_breached": {
    status: "RESERVED",
    module: "tickets",
    group: "Tickets / OS",
    label: "SLA vencido",
    description: "Alerta de prazo de início vencido.",
    toRole: "equipe",
    toDescription: "Equipe (sino interno)",
    reservedNote: "Somente notificação interna atualmente",
    defaultSenderProfile: "SUPPORT",
    ccClass: "NO_CC",
  },
  "ticket.completed": {
    status: "RESERVED",
    module: "tickets",
    group: "Tickets / OS",
    label: "OS concluída",
    description: "Aviso futuro de encerramento da OS.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado",
    reservedNote: "Reservado para fluxo de encerramento futuro",
    defaultSenderProfile: "UPDATES",
    ccClass: "NO_CC",
  },
  "ticket.client_response": {
    status: "RESERVED",
    module: "tickets",
    group: "Tickets / OS",
    label: "Retorno ao cliente",
    description: "Aviso futuro de retorno ao cliente.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado",
    reservedNote: "Reservado para fluxo de encerramento futuro",
    defaultSenderProfile: "UPDATES",
    ccClass: "NO_CC",
  },
  "proposal.sent": {
    status: "AVAILABLE",
    module: "propostas",
    group: "Propostas",
    label: "Proposta enviada",
    description:
      "E-mail com o link público da proposta ao cliente (1º envio ou reenvio).",
    toRole: "cliente",
    toDescription: "E-mail cadastrado do Client da proposta",
    replyToDescription: "Caixa EMAIL_FROM (legado — sem Reply-To explícito)",
    defaultSenderProfile: "PROPOSALS",
    ccClass: "NO_CC",
    ccBlockedNote:
      "CC bloqueado: o link /proposta/[token] permite visualizar e aceitar/recusar a proposta — poder de ação exclusivo do destinatário.",
  },
  "contract.sent": {
    status: "AVAILABLE",
    module: "contratos",
    group: "Contratos",
    label: "Contrato enviado",
    description:
      "E-mail com o link público de assinatura do contrato ao cliente.",
    toRole: "cliente",
    toDescription: "E-mail cadastrado do Client do contrato",
    replyToDescription: "Caixa EMAIL_FROM (legado — sem Reply-To explícito)",
    defaultSenderProfile: "PROPOSALS",
    ccClass: "NO_CC",
    ccBlockedNote:
      "CC bloqueado: o link /contrato/[token] permite assinar o contrato — poder de ação exclusivo do signatário.",
  },
  "billing.charge_issued": {
    status: "AVAILABLE",
    module: "cobranca",
    group: "Cobrança",
    label: "Cobrança emitida",
    description:
      "E-mail de cobrança com o link público de pagamento da fatura.",
    toRole: "cliente",
    toDescription: "E-mail cadastrado do Client da fatura",
    replyToDescription: "Caixa EMAIL_FROM (legado — sem Reply-To explícito)",
    defaultSenderProfile: "FINANCE",
    ccClass: "SAFE_CC",
    previewSupported: true,
  },
  "crm.deal_manual": {
    status: "AVAILABLE",
    module: "crm",
    group: "CRM",
    label: "E-mail manual do negócio",
    description:
      "Envio manual a partir do detalhe do Deal (destinatário e corpo digitados).",
    toRole: "destinatario_manual",
    toDescription: "E-mail informado pelo operador na confirmação",
    replyToDescription: "Caixa EMAIL_FROM (legado — sem Reply-To explícito)",
    defaultSenderProfile: "CONTACT",
    ccClass: "SAFE_CC",
  },
  "client.welcome": {
    status: "AVAILABLE",
    module: "clientes",
    group: "Cliente / Onboarding",
    label: "Boas-vindas (ativação)",
    description:
      "E-mail de boas-vindas na primeira transição comercial LEAD/NEGOTIATION → ACTIVE. Não dispara em create/import/identity/onboarding.",
    toRole: "cliente",
    toDescription: "E-mail atual cadastrado do Client (Client.email)",
    replyToDescription:
      "Caixa humana CONTACT (Reply-To = From do perfil Contato)",
    defaultSenderProfile: "CONTACT",
    ccClass: "SAFE_CC",
    previewSupported: true,
  },
};

const KEY_SET = new Set<string>(EMAIL_EVENT_KEYS);

export function isEmailEventKey(value: string): value is EmailEventKey {
  return KEY_SET.has(value);
}

export function parseEmailEventKey(value: string): EmailEventKey | null {
  return isEmailEventKey(value) ? value : null;
}

/** Só AVAILABLE podem ser gravados nesta etapa. */
export function isConfigurableEmailEvent(key: EmailEventKey): boolean {
  return EMAIL_EVENTS[key].status === "AVAILABLE";
}

/**
 * CC permitido no resolve/UI: AVAILABLE + ccClass SAFE_CC.
 * NO_CC (aprovação com token / RESERVED) → false.
 */
export function isCcDispatchSupported(key: EmailEventKey): boolean {
  const meta = EMAIL_EVENTS[key];
  return meta.status === "AVAILABLE" && meta.ccClass === "SAFE_CC";
}

export function getEventSenderProfileLabel(key: EmailEventKey): string {
  return EMAIL_SENDER_PROFILE_LABELS[EMAIL_EVENTS[key].defaultSenderProfile];
}

/** Eventos agrupados na ordem do registry — para a UI. */
export function listEmailEventsByGroup(): {
  group: string;
  events: { key: EmailEventKey; meta: EmailEventMeta }[];
}[] {
  const map = new Map<string, { key: EmailEventKey; meta: EmailEventMeta }[]>();
  for (const key of EMAIL_EVENT_KEYS) {
    const meta = EMAIL_EVENTS[key];
    const list = map.get(meta.group) ?? [];
    list.push({ key, meta });
    map.set(meta.group, list);
  }
  return [...map.entries()].map(([group, events]) => ({ group, events }));
}
