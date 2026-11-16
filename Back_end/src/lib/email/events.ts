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
  /** Parecer da Task vinculada — substituído na 2D pelo pedido de confirmação. */
  "ticket.execution_completed",
  /** 2D: parecer + botões de aceite/contestação (token) ao solicitante. */
  "ticket.closure_confirmation_requested",
  /** 2D: aviso interno de contestação à equipe (sem token). */
  "ticket.contested",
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
  /** 2D: aviso de encerramento (aceite, prazo vencido ou gestor) + avaliação. */
  "ticket.completed",
  /** 2E: comunicação manual (templates fixos) da equipe ao solicitante. */
  "ticket.client_response",
  /** Comerciais — Etapa 7 (envios reais já existentes). */
  "proposal.sent",
  "contract.sent",
  "billing.charge_issued",
  /** Recibo após liquidação da fatura (sem link de pagamento). */
  "billing.payment_confirmed",
  /** Relatório mensal do fechamento por horas (informativo, sem cobrança). */
  "billing.monthly_statement",
  "crm.deal_manual",
  /** Cliente — 1ª ativação comercial (LEAD|NEGOTIATION → ACTIVE). */
  "client.welcome",
  /** Ciclo de vida do cliente SaaS (PR 4A) — um e-mail por transição de estado. */
  "lifecycle.trial_started",
  "lifecycle.awaiting_payment",
  "lifecycle.active",
  "lifecycle.grace_period",
  "lifecycle.read_only",
  "lifecycle.suspended",
  "lifecycle.cancelled",
  /** Projetos — Etapa 13B (avisos internos à equipe). */
  "project.review_requested",
  "project.approved",
  "project.stage_completed",
  "project.created",
  "project.planning_approval_requested",
  /** PDF da documentação do projeto ao Client, ao concluir o Beta. */
  "project.documentation_delivered",
  /** Legados — registry Etapa 15 (envio existente; CC/sender centralizados). */
  "auth.password_reset",
  "activity.missing_task",
  "retention.archived",
  "editorial.reminder",
  /** Feature-035: cadastro, pagamento e falhas dos clientes SaaS (equipe). */
  "saas.business",
  "report.manual",
  "jornada.report",
  "site.contact",
  "site.notification",
  "intake.solar_client",
  "intake.solar_team",
  "intake.ultratech_client",
  "intake.ultratech_team",
  "email.settings_test",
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
  | "clientes"
  | "planejamentos"
  | "auth"
  | "sistema"
  | "site"
  | "editorial"
  | "relatorios"
  | "atividades"
  | "retencao"
  | "intake";

/** Capacidade de template transacional na Central (Etapa 15). */
export type EmailTemplateCapability =
  | "FULL_OVERRIDE_ALLOWED"
  | "SYSTEM_ONLY"
  | "PREVIEW_ONLY";

/**
 * Política de entrega vs horário comercial da empresa (CompanyInfo).
 * IMMEDIATE_ALLOWED só quando declarado explicitamente no registry.
 */
export type EmailDeliveryPolicy =
  | "BUSINESS_HOURS_ONLY"
  | "IMMEDIATE_ALLOWED"
  | "INTERNAL_UNRESTRICTED";

/** Papéis externos (Client / solicitante / aprovador) — default BUSINESS_HOURS. */
const EXTERNAL_TO_ROLES = new Set([
  "cliente",
  "solicitante",
  "aprovador",
  "visitante",
]);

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
  /** Override/preview na UI — quando omitido, trata como SYSTEM_ONLY implícito. */
  templateCapability?: EmailTemplateCapability;
  /**
   * Entrega vs horário comercial. Omitido = default seguro:
   * externo → BUSINESS_HOURS_ONLY; interno → INTERNAL_UNRESTRICTED.
   * IMMEDIATE_ALLOWED nunca é inferido — só declaração explícita.
   */
  deliveryPolicy?: EmailDeliveryPolicy;
}

/**
 * Ciclo de vida do cliente SaaS (lib/ciclo-vida): sempre ao cliente, sempre
 * pela fila do horário comercial — a fila dá a unicidade por transição no
 * banco e revalida a etapa do Deal na hora do envio (pagou de madrugada, o
 * aviso de suspensão das 8h não sai). Template só do sistema por ora.
 */
function lifecycleEventMeta(
  label: string,
  description: string,
  defaultSenderProfile: EmailSenderProfile,
): EmailEventMeta {
  return {
    status: "AVAILABLE",
    module: "clientes",
    group: "Ciclo de vida do cliente",
    label,
    description,
    toRole: "cliente",
    toDescription: "Financeiro do Client (ou Client.email)",
    defaultSenderProfile,
    ccClass: "SAFE_CC",
    templateCapability: "SYSTEM_ONLY",
    deliveryPolicy: "BUSINESS_HOURS_ONLY",
  };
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
    templateCapability: "FULL_OVERRIDE_ALLOWED",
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
  "ticket.execution_completed": {
    status: "RESERVED",
    module: "tickets",
    group: "Tickets / OS",
    label: "Chamado resolvido (parecer)",
    description:
      "Parecer da execução enviado ao solicitante quando o chamado era resolvido.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado (requesterEmail)",
    reservedNote:
      "Substituído por “Confirmação de conclusão”, que leva o mesmo parecer com os botões de aceite e correção — sem dois e-mails no mesmo momento.",
    defaultSenderProfile: "UPDATES",
    ccClass: "NO_CC",
    previewSupported: true,
    templateCapability: "PREVIEW_ONLY",
  },
  "ticket.closure_confirmation_requested": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Confirmação de conclusão",
    description:
      "Parecer da execução com os botões “Confirmar conclusão” e “Solicitar correção”, enviado quando todas as tarefas do chamado são concluídas. O prazo de manifestação (2 dias úteis) conta da entrega.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado (requesterEmail)",
    defaultSenderProfile: "UPDATES",
    ccClass: "NO_CC",
    ccBlockedNote:
      "CC não aplicado: o e-mail contém link/token que aceita ou contesta a conclusão, destinado só ao solicitante.",
    templateCapability: "SYSTEM_ONLY",
  },
  "ticket.contested": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Contestação do solicitante",
    description:
      "Aviso interno quando o solicitante pede correção: o mesmo chamado é reaberto com prioridade urgente.",
    toRole: "equipe",
    toDescription: "Equipe configurada para abertura da OS",
    defaultSenderProfile: "SUPPORT",
    ccClass: "SAFE_CC",
    templateCapability: "SYSTEM_ONLY",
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
    templateCapability: "SYSTEM_ONLY",
    /** Token de ação — não pode aguardar segunda-feira. */
    deliveryPolicy: "IMMEDIATE_ALLOWED",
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
    templateCapability: "SYSTEM_ONLY",
    deliveryPolicy: "IMMEDIATE_ALLOWED",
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
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "OS encerrada",
    description:
      "Aviso de encerramento ao solicitante — com o motivo real (confirmação, prazo vencido sem manifestação ou decisão do gestor) e o link de avaliação.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado",
    defaultSenderProfile: "UPDATES",
    ccClass: "NO_CC",
    ccBlockedNote:
      "CC não aplicado: o e-mail contém o link/token de avaliação do atendimento, destinado só ao solicitante.",
    templateCapability: "SYSTEM_ONLY",
  },
  "ticket.client_response": {
    status: "AVAILABLE",
    module: "tickets",
    group: "Tickets / OS",
    label: "Comunicação manual ao solicitante",
    description:
      "Mensagem enviada por um administrador do Help Desk a partir de um dos modelos fixos do chamado, revisada antes do envio.",
    toRole: "solicitante",
    toDescription: "Solicitante do chamado (requesterEmail)",
    defaultSenderProfile: "UPDATES",
    ccClass: "NO_CC",
    ccBlockedNote:
      "CC não aplicado: a mensagem é individual e pode conter dados do atendimento destinados só ao solicitante.",
    templateCapability: "SYSTEM_ONLY",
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
    templateCapability: "SYSTEM_ONLY",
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
    templateCapability: "SYSTEM_ONLY",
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
    templateCapability: "FULL_OVERRIDE_ALLOWED",
  },
  "billing.payment_confirmed": {
    status: "AVAILABLE",
    module: "cobranca",
    group: "Cobrança",
    label: "Pagamento confirmado",
    description:
      "Recibo automático enviado ao cliente após a liquidação da fatura (sem link de pagamento).",
    toRole: "cliente",
    toDescription:
      "Destinatário financeiro funcional (FINANCE) ou e-mail cadastrado do Client",
    replyToDescription: "Caixa EMAIL_FROM (legado — sem Reply-To explícito)",
    defaultSenderProfile: "FINANCE",
    ccClass: "SAFE_CC",
    previewSupported: true,
    templateCapability: "FULL_OVERRIDE_ALLOWED",
  },
  "billing.monthly_statement": {
    status: "AVAILABLE",
    module: "cobranca",
    group: "Cobrança",
    label: "Relatório financeiro mensal",
    description:
      "Resumo dos serviços do período (projetos, chamados e taxas) enviado ao cliente a partir de um fechamento finalizado. Informativo: não gera nem leva cobrança.",
    toRole: "cliente",
    toDescription:
      "Destinatário financeiro funcional (FINANCE) ou e-mail cadastrado do Client",
    replyToDescription: "Caixa EMAIL_FROM (legado — sem Reply-To explícito)",
    defaultSenderProfile: "FINANCE",
    ccClass: "SAFE_CC",
    templateCapability: "SYSTEM_ONLY",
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
    templateCapability: "FULL_OVERRIDE_ALLOWED",
  },
  "lifecycle.trial_started": lifecycleEventMeta(
    "Teste iniciado",
    "Boas-vindas ao teste grátis, com o botão de dúvidas no WhatsApp.",
    "CONTACT",
  ),
  "lifecycle.awaiting_payment": lifecycleEventMeta(
    "Fim do teste — aguardando pagamento",
    "Fim do teste com valor, vencimento e link de pagamento da 1ª mensalidade. Marca a fatura como cobrada (o ciclo de cobrança não reenvia).",
    "FINANCE",
  ),
  "lifecycle.active": lifecycleEventMeta(
    "Acesso ativo",
    "Pagamento confirmado e acesso ativo, com o link da plataforma.",
    "FINANCE",
  ),
  "lifecycle.grace_period": lifecycleEventMeta(
    "Carência — pagamento vencido",
    "Mensalidade vencida (D+1 a D+3), com o link para regularizar.",
    "FINANCE",
  ),
  "lifecycle.read_only": lifecycleEventMeta(
    "Atraso — limitação pendente",
    "Mensalidade em atraso: a limitação do acesso está pendente; link para regularizar e evitá-la.",
    "FINANCE",
  ),
  "lifecycle.suspended": lifecycleEventMeta(
    "Assinatura suspensa",
    "Assinatura suspensa na LeadForge por falta de pagamento; a restrição do acesso na plataforma ainda está pendente. Link para reativar.",
    "FINANCE",
  ),
  "lifecycle.cancelled": lifecycleEventMeta(
    "Assinatura encerrada",
    "Encerramento da assinatura, com o botão de atendimento no WhatsApp.",
    "CONTACT",
  ),
  "project.review_requested": {
    status: "AVAILABLE",
    module: "planejamentos",
    group: "Projetos",
    label: "Projeto em revisão",
    description:
      "Aviso interno quando o ProjectPlan entra efetivamente em IN_REVIEW.",
    toRole: "equipe",
    toDescription:
      "Equipe do Space (mesmo destino de abertura de OS / resolveOpeningRecipients)",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
    previewSupported: true,
    templateCapability: "PREVIEW_ONLY",
  },
  "project.approved": {
    status: "AVAILABLE",
    module: "planejamentos",
    group: "Projetos",
    label: "Projeto aprovado",
    description:
      "Aviso interno quando o ProjectPlan é aprovado explicitamente.",
    toRole: "equipe",
    toDescription:
      "Equipe do Space (mesmo destino de abertura de OS / resolveOpeningRecipients)",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
    previewSupported: true,
    templateCapability: "PREVIEW_ONLY",
  },
  "project.stage_completed": {
    status: "AVAILABLE",
    module: "planejamentos",
    group: "Projetos",
    label: "Etapa QA/Beta/Garantia concluída",
    description:
      "Aviso interno ao concluir etapa com code QA, BETA ou WARRANTY.",
    toRole: "equipe",
    toDescription:
      "Equipe do Space (mesmo destino de abertura de OS / resolveOpeningRecipients)",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
    previewSupported: true,
    templateCapability: "PREVIEW_ONLY",
  },
  "project.created": {
    status: "AVAILABLE",
    module: "planejamentos",
    group: "Projetos",
    label: "Projeto criado",
    description:
      "Informa o Client que o projeto entrou em levantamento (BACKLOG). Sem planejamento técnico ainda.",
    toRole: "cliente",
    toDescription: "Client.email do projeto",
    defaultSenderProfile: "CONTACT",
    ccClass: "SAFE_CC",
    previewSupported: true,
    templateCapability: "FULL_OVERRIDE_ALLOWED",
  },
  "project.planning_approval_requested": {
    status: "AVAILABLE",
    module: "planejamentos",
    group: "Projetos",
    label: "Aprovação do planejamento",
    description:
      "Link/token para o Client aprovar ou solicitar ajustes no planejamento técnico — antes do Desenvolvimento. Distinto da revisão final (project.approved).",
    toRole: "cliente",
    toDescription: "Client.email do projeto",
    defaultSenderProfile: "CONTACT",
    ccClass: "NO_CC",
    ccBlockedNote:
      "CC não aplicado: o e-mail contém link/token de aprovação destinado só ao cliente.",
    previewSupported: true,
    templateCapability: "SYSTEM_ONLY",
    /** Token de ação — não pode aguardar segunda-feira. */
    deliveryPolicy: "IMMEDIATE_ALLOWED",
  },
  "project.documentation_delivered": {
    status: "AVAILABLE",
    module: "planejamentos",
    group: "Projetos",
    label: "Documentação do projeto",
    description:
      "Envia ao Client o PDF da documentação do projeto (definição, planejamento técnico e tarefas) quando o Beta é concluído. O mesmo PDF fica na aba Arquivos.",
    toRole: "cliente",
    toDescription: "Client.email do projeto",
    defaultSenderProfile: "CONTACT",
    ccClass: "SAFE_CC",
    previewSupported: true,
    templateCapability: "SYSTEM_ONLY",
  },
  "auth.password_reset": {
    status: "AVAILABLE",
    module: "auth",
    group: "Autenticação",
    label: "Redefinição de senha",
    description:
      "Link de redefinição de senha do painel (token de uso único no corpo).",
    toRole: "usuario",
    toDescription: "E-mail cadastrado do usuário que solicitou a redefinição",
    defaultSenderProfile: "NO_REPLY",
    ccClass: "NO_CC",
    ccBlockedNote:
      "CC bloqueado: o e-mail contém token de redefinição de senha.",
    templateCapability: "SYSTEM_ONLY",
  },
  "activity.missing_task": {
    status: "AVAILABLE",
    module: "atividades",
    group: "Atividades / Meu dia",
    label: "Tarefa ociosa (lembrete)",
    description:
      "Aviso ao colaborador quando há tarefa parada no Meu dia por tempo configurado.",
    toRole: "colaborador",
    toDescription:
      "E-mail do usuário dono da notificação, se habilitado em Usuários → Notificações por e-mail (IA nunca recebe)",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "retention.archived": {
    status: "AVAILABLE",
    module: "retencao",
    group: "Retenção / Arquivamento",
    label: "Relatório de arquivamento",
    description:
      "Resumo interno após arquivar cards concluídos além do prazo de retenção.",
    toRole: "equipe",
    toDescription: "Caixa administrativa (EMAIL_FROM / config SMTP)",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "editorial.reminder": {
    status: "AVAILABLE",
    module: "editorial",
    group: "Calendário editorial",
    label: "Lembrete de posts",
    description:
      "Lembrete de publicações agendadas e feriados próximos do calendário editorial.",
    toRole: "equipe",
    toDescription:
      "Usuários habilitados em Usuários → Notificações por e-mail (IA nunca recebe)",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "saas.business": {
    status: "AVAILABLE",
    module: "sistema",
    group: "SaaS — clientes e cobrança",
    label: "Avisos de clientes SaaS",
    description:
      "Cadastro, pagamento, Pix vencido, recusa, estorno, encerramento e acesso ao LegisPro dos clientes SaaS.",
    toRole: "equipe",
    toDescription:
      "Donos e Masters habilitados em Usuários → Notificações por e-mail (IA nunca recebe)",
    defaultSenderProfile: "NO_REPLY",
    ccClass: "NO_CC",
  },
  "report.manual": {
    status: "AVAILABLE",
    module: "relatorios",
    group: "Relatórios",
    label: "Relatório manual (painel)",
    description:
      "Envio de relatório gerado no painel para destinatários escolhidos pelo operador.",
    toRole: "destinatario",
    toDescription: "E-mails informados na ação de envio",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "jornada.report": {
    status: "AVAILABLE",
    module: "relatorios",
    group: "Relatórios",
    label: "Relatório de jornada",
    description:
      "Resumo de jornada de trabalho enviado pelo painel (colaborador ou consolidado).",
    toRole: "destinatario",
    toDescription: "E-mail informado no formulário de envio",
    defaultSenderProfile: "UPDATES",
    ccClass: "SAFE_CC",
  },
  "site.contact": {
    status: "AVAILABLE",
    module: "site",
    group: "Site / Formulários",
    label: "Confirmação de contato",
    description:
      "Confirmação automática ao visitante após enviar o formulário de contato.",
    toRole: "visitante",
    toDescription: "E-mail informado no formulário",
    defaultSenderProfile: "CONTACT",
    ccClass: "SAFE_CC",
  },
  "site.notification": {
    status: "AVAILABLE",
    module: "site",
    group: "Site / Formulários",
    label: "Aviso interno de contato",
    description:
      "Notificação à equipe quando um novo contato chega pelo site (Reply-To = visitante).",
    toRole: "equipe",
    toDescription: "EMAIL_ADMIN ou caixa configurada",
    defaultSenderProfile: "CONTACT",
    ccClass: "SAFE_CC",
  },
  "intake.solar_client": {
    status: "AVAILABLE",
    module: "intake",
    group: "Intake / Solar",
    label: "Confirmação — projeto solar",
    description:
      "Confirmação ao solicitante após intake de microgeração (Ultratech).",
    toRole: "solicitante",
    toDescription: "E-mail informado no formulário",
    defaultSenderProfile: "CONTACT",
    ccClass: "SAFE_CC",
  },
  "intake.solar_team": {
    status: "AVAILABLE",
    module: "intake",
    group: "Intake / Solar",
    label: "Aviso interno — projeto solar",
    description:
      "Notificação à Ultratech sobre nova solicitação de microgeração.",
    toRole: "equipe",
    toDescription: "Caixa Ultratech configurada no intake",
    defaultSenderProfile: "SUPPORT",
    ccClass: "SAFE_CC",
  },
  "intake.ultratech_client": {
    status: "AVAILABLE",
    module: "intake",
    group: "Intake / Ultratech",
    label: "Confirmação — serviço elétrico",
    description:
      "Confirmação ao solicitante após intake de serviço elétrico Ultratech.",
    toRole: "solicitante",
    toDescription: "E-mail informado no formulário",
    defaultSenderProfile: "CONTACT",
    ccClass: "SAFE_CC",
  },
  "intake.ultratech_team": {
    status: "AVAILABLE",
    module: "intake",
    group: "Intake / Ultratech",
    label: "Aviso interno — serviço elétrico",
    description: "Notificação à Ultratech sobre novo lead de serviço elétrico.",
    toRole: "equipe",
    toDescription: "Caixa Ultratech configurada no intake",
    defaultSenderProfile: "SUPPORT",
    ccClass: "SAFE_CC",
  },
  "email.settings_test": {
    status: "AVAILABLE",
    module: "sistema",
    group: "Sistema / Configurações",
    label: "Teste de SMTP (admin)",
    description:
      "E-mail de diagnóstico enviado pela tela Configurações > E-mails > Teste.",
    toRole: "admin",
    toDescription: "Endereço informado pelo administrador no teste",
    defaultSenderProfile: "CONTACT",
    ccClass: "NO_CC",
    ccBlockedNote: "Ferramenta de diagnóstico — sem CC.",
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

export const EMAIL_DELIVERY_POLICY_LABELS: Record<EmailDeliveryPolicy, string> =
  {
    BUSINESS_HOURS_ONLY: "Somente horário comercial",
    IMMEDIATE_ALLOWED: "Imediato (exceção)",
    INTERNAL_UNRESTRICTED: "Interno (sem fila comercial)",
  };

/**
 * Política efetiva. IMMEDIATE_ALLOWED nunca é inventado pelo nome do evento —
 * só declaração explícita no registry. Externos sem declaração → BUSINESS_HOURS.
 */
export function resolveDeliveryPolicy(key: EmailEventKey): EmailDeliveryPolicy {
  const meta = EMAIL_EVENTS[key];
  if (meta.deliveryPolicy) return meta.deliveryPolicy;
  if (EXTERNAL_TO_ROLES.has(meta.toRole)) return "BUSINESS_HOURS_ONLY";
  return "INTERNAL_UNRESTRICTED";
}

export function isBusinessHoursGated(key: EmailEventKey): boolean {
  return resolveDeliveryPolicy(key) === "BUSINESS_HOURS_ONLY";
}
