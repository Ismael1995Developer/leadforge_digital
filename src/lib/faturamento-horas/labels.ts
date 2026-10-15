/** Rótulos em português do fechamento por horas — isomórfico (tela e export). */

export const SOURCE_LABEL: Record<string, string> = {
  PROJECT_TIME: "Projeto",
  TICKET_TIME: "Chamado",
  BETA_MONITORING_FEE: "Taxa Beta",
  EXTENDED_WARRANTY_FEE: "Garantia estendida",
};

export const NON_BILLABLE_LABEL: Record<string, string> = {
  NON_BILLABLE_PROJECT: "Correção no Beta (reserva do projeto)",
  NON_BILLABLE_WARRANTY: "Garantia",
  NON_BILLABLE_OTHER: "Cortesia / outro",
};

export const BILLING_KIND_LABEL: Record<string, string> = {
  PENDING: "Sem decisão",
  BILLABLE: "Faturável",
  ...NON_BILLABLE_LABEL,
};

export const RATE_SOURCE_LABEL: Record<string, string> = {
  TICKET_TRIAGE: "Congelada na triagem",
  TASK: "Tarefa",
  PROJECT: "Projeto",
  CONTRACT: "Contrato",
  CLIENT: "Cliente",
  USER_SPACE: "Colaborador",
  PROJECT_DEFAULT: "Hora de Projeto (padrão)",
  SPACE: "Valor/hora do espaço (legado)",
  FIXED_FEE: "Valor fixo",
  NONE: "—",
};

export const RUN_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Rascunho",
  FINALIZED: "Finalizado",
  INVOICED: "Cobrado",
  CANCELLED: "Cancelado",
};

export const RUN_ORIGIN_LABEL: Record<string, string> = {
  MANUAL: "Manual",
  MONTHLY_AUTO: "Mensal automático",
};

export const BILLING_MODEL_LABEL: Record<string, string> = {
  HOURLY: "Por hora",
  FIXED_PRICE: "Preço fechado",
  HYBRID: "Híbrido (fechado + adicionais autorizados)",
};

export const EXCLUSION_LABEL: Record<string, string> = {
  BILLING_MODEL_UNSET: "Projeto sem modalidade de cobrança definida",
  FIXED_PRICE:
    "Projeto de preço fechado — receita pelo contrato (hora conta só em realizado/custo)",
  HYBRID_NOT_AUTHORIZED:
    "Projeto híbrido — tarefa não autorizada como adicional",
  UNCLASSIFIED: "Sem classificação normal/extra",
  TICKET_UNDECIDED: "Chamado sem decisão de faturamento",
  TICKET_NOT_CLOSED:
    "Chamado ainda não encerrado — cobra no mês do encerramento",
  AI_ORIGIN_UNTRUSTED:
    "Sessão automatizada sem origem confiável — revisar antes de cobrar",
  TICKET_CONVERTED_NO_PROJECT:
    "Chamado convertido em projeto sem projeto de origem ativo — revisar",
  TICKET_CANCELLED: "Chamado cancelado",
  TICKET_CLOSED_WITHOUT_DATE: "Chamado encerrado sem data de encerramento",
  NO_RATE: "Sem valor/hora configurado",
  NO_CLIENT: "Sem cliente vinculado",
};
