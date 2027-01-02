/**
 * Catálogo e sanitização da trilha de auditoria — regras PURAS.
 *
 * Duas travas desenhadas para sobreviver a quem vier depois:
 *
 * 1. **Catálogo fechado.** Um tipo novo exige entrar nesta lista, o que força
 *    a pergunta "isso é evento relevante ou é rastreio de clique?". A §6 do
 *    briefing proíbe o segundo.
 * 2. **Allowlist por entidade.** O diff só enxerga campos declarados aqui.
 *    Um `changes` montado com o payload inteiro não passa: senha, token e
 *    conteúdo privado simplesmente não têm como entrar. A blocklist logo
 *    abaixo é defesa em profundidade, para o caso de alguém acrescentar um
 *    campo perigoso à allowlist por descuido.
 */

export const AUDIT_TYPES = [
  // Acesso
  "LOGIN",
  "LOGIN_FAILED",
  "LOGOUT",
  "SESSION_REVOKED",
  "TWO_FACTOR_DISABLED",
  "PASSWORD_CHANGED",
  "EMAIL_VERIFIED",
  // Feature-076.6: métodos de acesso da própria conta.
  "PASSWORD_SET",
  "IDENTITY_LINKED",
  "IDENTITY_UNLINKED",
  // Usuários e permissões
  "USER_CREATED",
  "USER_UPDATED",
  "USER_DELETED",
  "PERMISSION_CHANGED",
  "API_KEY_CREATED",
  "API_KEY_REVOKED",
  // Tarefas
  "TASK_CREATED",
  "TASK_UPDATED",
  "TASK_COMPLETED",
  "TIMER_STARTED",
  "TIMER_STOPPED",
  // Projetos
  "PROJECT_CREATED",
  "PROJECT_UPDATED",
  "PROJECT_STAGE_CHANGED",
  // Chamados
  "TICKET_TRIAGED",
  "TICKET_APPROVED",
  "TICKET_REJECTED",
  // Fechamento por horas (lib/faturamento-horas)
  "BILLING_RUN_CREATED",
  "BILLING_RUN_RECALCULATED",
  "BILLING_RUN_FINALIZED",
  "BILLING_RUN_CANCELLED",
  "BILLING_RUN_INVOICED",
  // Lançamentos do Financeiro (lib/financeiro) — sem valor no `changes`: a
  // trilha é lida por quem pode não ver remuneração.
  "INVOICE_CREATED",
  "INVOICE_UPDATED",
  "INVOICE_PAID",
  "INVOICE_CANCELLED",
  "INVOICE_DELETED",
  // Relatórios e configuração
  "REPORT_SENT",
  "REPORT_EXPORTED",
  "SETTINGS_CHANGED",
  // Cofre de Acessos
  "VAULT_EXPORTED",
  "VAULT_SECRET_REVEALED",
  // Acesso administrativo entre tenants (Master)
  "TENANT_CONTEXT_SWITCHED",
  // Prospecção — exclusão definitiva (irreversível, só admin)
  "PROSPECT_SEARCH_DELETED",
  // Ações manuais na Bolten (lib/bolten-acoes) — operador confirma que fez.
  "BOLTEN_ACTION_CONFIRMED",
  // Conciliação da apuração mensal do custo Bolten com a conta a pagar real.
  "BOLTEN_COST_RECONCILED",
  // Provider Framework (lib/provedores): operador confirma/resolve a operação.
  "PROVIDER_OPERATION_CONFIRMED",
  "PROVIDER_OPERATION_RESOLVED",
  // Metas (lib/goals): a trilha autoritativa é GoalRevision; isto é o espelho.
  "GOAL_CREATED",
  "GOAL_UPDATED",
  "GOAL_ARCHIVED",
  // Canais de atendimento (conta do Telegram via QR, Feature-010).
  "CHANNEL_CONNECT_STARTED",
  "CHANNEL_DISCONNECTED",
] as const;

export type AuditType = (typeof AUDIT_TYPES)[number];

export const AUDIT_MODULES = [
  "acesso",
  "usuarios",
  "tarefas",
  "planejamentos",
  "tickets",
  "financeiro",
  "relatorios",
  "configuracoes",
  "acessos",
  "prospeccao",
] as const;

export type AuditModule = (typeof AUDIT_MODULES)[number];

export type AuditResult = "OK" | "DENIED" | "ERROR";

/** Rótulos em português para a tela — o tipo cru nunca aparece ao usuário. */
export const AUDIT_TYPE_LABELS: Record<AuditType, string> = {
  LOGIN: "Entrou no sistema",
  LOGIN_FAILED: "Falha de autenticação",
  LOGOUT: "Saiu do sistema",
  SESSION_REVOKED: "Sessão encerrada por administrador",
  TWO_FACTOR_DISABLED: "Verificação em duas etapas desativada",
  PASSWORD_CHANGED: "Senha alterada",
  PASSWORD_SET: "Primeira senha definida",
  IDENTITY_LINKED: "Acesso externo vinculado",
  IDENTITY_UNLINKED: "Acesso externo desvinculado",
  EMAIL_VERIFIED: "E-mail confirmado",
  USER_CREATED: "Usuário criado",
  USER_UPDATED: "Usuário alterado",
  USER_DELETED: "Usuário removido",
  PERMISSION_CHANGED: "Permissões alteradas",
  API_KEY_CREATED: "Chave de API de agente gerada",
  API_KEY_REVOKED: "Chave de API de agente revogada",
  TASK_CREATED: "Tarefa criada",
  TASK_UPDATED: "Tarefa alterada",
  TASK_COMPLETED: "Tarefa concluída",
  TIMER_STARTED: "Cronômetro iniciado",
  TIMER_STOPPED: "Cronômetro parado",
  PROJECT_CREATED: "Projeto criado",
  PROJECT_UPDATED: "Projeto alterado",
  PROJECT_STAGE_CHANGED: "Etapa do projeto alterada",
  TICKET_TRIAGED: "Chamado triado",
  TICKET_APPROVED: "Chamado aprovado",
  TICKET_REJECTED: "Chamado rejeitado",
  BILLING_RUN_CREATED: "Fechamento por horas gerado",
  BILLING_RUN_RECALCULATED: "Fechamento por horas recalculado",
  BILLING_RUN_FINALIZED: "Fechamento por horas finalizado",
  BILLING_RUN_CANCELLED: "Fechamento por horas cancelado",
  BILLING_RUN_INVOICED: "Cobrança gerada a partir do fechamento",
  INVOICE_CREATED: "Lançamento criado",
  INVOICE_UPDATED: "Lançamento alterado",
  INVOICE_PAID: "Pagamento de lançamento registrado",
  INVOICE_CANCELLED: "Lançamento cancelado",
  INVOICE_DELETED: "Lançamento excluído (duplicidade)",
  REPORT_SENT: "Relatório enviado",
  REPORT_EXPORTED: "Relatório exportado",
  SETTINGS_CHANGED: "Configuração alterada",
  VAULT_EXPORTED: "Cofre de acessos exportado",
  VAULT_SECRET_REVEALED: "Senha do cofre revelada",
  TENANT_CONTEXT_SWITCHED: "Acesso administrativo a outro tenant",
  PROSPECT_SEARCH_DELETED: "Pesquisa de prospecção excluída",
  BOLTEN_ACTION_CONFIRMED: "Ação na Bolten confirmada",
  BOLTEN_COST_RECONCILED: "Custo Bolten conciliado",
  PROVIDER_OPERATION_CONFIRMED: "Operação em provider confirmada",
  PROVIDER_OPERATION_RESOLVED:
    "Operação em provider com resultado incerto resolvida",
  GOAL_CREATED: "Meta criada",
  GOAL_UPDATED: "Meta alterada",
  GOAL_ARCHIVED: "Meta arquivada",
  CHANNEL_CONNECT_STARTED: "Conexão de canal de atendimento iniciada",
  CHANNEL_DISCONNECTED: "Canal de atendimento desconectado",
};

/**
 * Campos que o diff pode registrar, por entidade. Só entra aqui o que um
 * administrador precisa ver para entender uma mudança — nada de conteúdo
 * livre longo (descrição, objetivo, mensagem), que é onde dado pessoal e
 * privado costuma se esconder.
 */
export const AUDIT_FIELD_ALLOWLIST: Record<string, readonly string[]> = {
  User: [
    "name",
    "email",
    "role",
    "active",
    "spaces",
    "whatsappSpaces",
    "emailNotifications",
  ],
  Task: [
    "title",
    "status",
    "priority",
    "assigneeId",
    "teamRoleId",
    "dueDate",
    "estimatedMinutes",
    "projectPlanStageId",
    "requiredForStageCompletion",
    "additionalBillingAuthorized",
  ],
  ProjectPlan: [
    "name",
    "status",
    "complexity",
    "startDate",
    "endDate",
    "plannedEstimatedMinutes",
    "billingModel",
  ],
  Ticket: [
    "status",
    "priority",
    "triageState",
    "workKind",
    "billingKind",
    "estimatedMinutes",
  ],
  PricingSettings: [
    "planningDefaultMinutes",
    "planningMaxMinutes",
    "taskEstimateMaxMinutes",
    "betaReserveDefaultMinutes",
    "warrantyDefaultDays",
    "hourlyBillingMonthlyDraft",
    "hourlyBillingMonthlyAutoInvoice",
  ],
  BillingRun: [
    "status",
    "totalAmountCents",
    "invoiceId",
    "invoiceStatus",
    "cancelReason",
  ],
  // Só o que o operador registrou — nunca a observação livre (`note`).
  BoltenProjectAction: ["action", "status", "appliedAt", "clientId"],
  // Nunca a observação livre (`note`) nem o id da conta no provider.
  ProviderOperation: [
    "platform",
    "kind",
    "status",
    "appliedAt",
    "clientId",
    "resolution",
  ],
  // Sem valor, valor pago, descrição, observação nem categoria: a trilha é
  // lida por administradores que podem não ver remuneração, e o valor de um
  // salário, o nome de quem recebe ou um "Folha de pagamento" vazariam aqui.
  Invoice: [
    "type",
    "status",
    "dueDate",
    "paidAt",
    "paymentMethod",
    "lineType",
    "recurring",
    "recurrenceEndDate",
    "recurrenceMaxOccurrences",
    "clientId",
  ],
  // Sem annualTarget: meta em R$ só com canReadFinance (D8).
  Goal: ["year", "metric", "distribution", "archivedAt", "version"],
};

/**
 * Nunca registrado, venha de onde vier. A allowlist já barraria, mas isto
 * fecha a porta para um campo sensível acrescentado lá sem perceber.
 */
const BLOCKED_FIELD =
  /senha|password|token|secret|cookie|authorization|hash|2fa|totp|backupcode|apikey|api_key/i;

export interface AuditChange {
  field: string;
  from: unknown;
  to: unknown;
}

/** Valor comparável e seguro de gravar: nada de objeto grande ou texto longo. */
function normalize(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value === "object") return "[objeto]";
  if (typeof value === "string") {
    return value.length > 120 ? `${value.slice(0, 117)}…` : value;
  }
  return value;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

/**
 * Diferenças entre antes e depois, restritas à allowlist da entidade.
 *
 * Campo fora da allowlist é ignorado em silêncio de propósito: o objetivo é
 * auditar o que importa, não provar ao chamador que ele mandou demais.
 */
export function diffFields(
  entity: string,
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): AuditChange[] {
  const allow = AUDIT_FIELD_ALLOWLIST[entity];
  if (!allow || !before || !after) return [];
  const changes: AuditChange[] = [];
  for (const field of allow) {
    if (BLOCKED_FIELD.test(field)) continue;
    if (!(field in before) && !(field in after)) continue;
    if (sameValue(before[field], after[field])) continue;
    changes.push({
      field,
      from: normalize(before[field]),
      to: normalize(after[field]),
    });
  }
  return changes;
}

/** `true` quando o tipo pertence ao catálogo (guarda de borda). */
export function isAuditType(value: unknown): value is AuditType {
  return (
    typeof value === "string" &&
    (AUDIT_TYPES as readonly string[]).includes(value)
  );
}

export function isAuditModule(value: unknown): value is AuditModule {
  return (
    typeof value === "string" &&
    (AUDIT_MODULES as readonly string[]).includes(value)
  );
}
