/**
 * Tipos do módulo Automações (integração N8N) — LeadForge OS Fase 5.
 */

import type { Automation, AutomationRun } from "@prisma/client";

/**
 * Categoria (`Automation.type`) que dispara sozinha quando um lead novo chega
 * pelo formulário público (`/api/public/leads`) — ver `triggerAutomationsByType`
 * em `repository.ts`. Pra uma automação disparar automaticamente nesse gatilho,
 * cadastre-a com essa categoria exata no campo "Categoria" do formulário.
 */
export const LEAD_NOVO_AUTOMATION_TYPE = "lead";

/**
 * Categoria (`Automation.type`) da automação de PUBLICAÇÃO de post orgânico
 * (Facebook/Instagram/Google Meu Negócio). Disparada por "Publicar" na aba
 * Publicações do cliente — ver `triggerAutomationsByType`. Cadastre a automação
 * com essa categoria exata apontando pro webhook do N8N que publica o post; o
 * N8N devolve o resultado por /api/webhooks/n8n (type "post.published").
 */
export const POST_PUBLISH_AUTOMATION_TYPE = "post-publish";

/**
 * Categorias (`Automation.type`) do fluxo de campanhas pagas (Fase 2). O motor
 * N8N cria a campanha SEMPRE pausada (`campaign-create`), e a ativação/pausa é
 * disparada manualmente pelo painel (`campaign-activate`/`campaign-pause`). O
 * N8N devolve o id da campanha na plataforma por /api/webhooks/n8n
 * (type "campaign.created"). Cadastre a automação com a categoria exata.
 */
export const CAMPAIGN_CREATE_AUTOMATION_TYPE = "campaign-create";
export const CAMPAIGN_ACTIVATE_AUTOMATION_TYPE = "campaign-activate";
export const CAMPAIGN_PAUSE_AUTOMATION_TYPE = "campaign-pause";

/**
 * Categorias (`Automation.type`) do LeadForge Precifica (Fase 6). Disparadas ao
 * gerar/aprovar/aceitar uma proposta com cálculo. Payload inclui id/title/total
 * /snapshot básico — o N8N pode notificar Slack, gerar tarefa no ClickUp, criar
 * link de pagamento no MP, etc. Cadastre a automação com a categoria exata.
 */
export const PROPOSAL_CREATED_AUTOMATION_TYPE = "proposal-created";
export const PROPOSAL_APPROVED_AUTOMATION_TYPE = "proposal-approved";
export const PROPOSAL_ACCEPTED_AUTOMATION_TYPE = "proposal-accepted";

/**
 * Categoria (`Automation.type`) da publicação social multi-canal (Facebook/
 * Instagram) via lib/social-publications — ver docs/n8n/README.md. Cadastre
 * a automação com esta categoria exata, `mode: WEBHOOK` ou `HIBRIDO`, e o
 * webhook de produção do workflow n8n de publicação.
 */
export const SOCIAL_POSTING_AUTOMATION_TYPE = "social_posting";

/**
 * Categorias (`Automation.type`) do ciclo de vida do negócio no CRM (CRM
 * Fase 6 — regras comerciais). Disparadas por lib/crm/repository.ts (criado/
 * ganho/perdido) e pela varredura diária de inatividade (ver
 * lib/crm/idle-sweep.ts + /api/cron/crm-inatividade) para o caso "parado".
 * Payload sempre inclui dealId/title/clientName — o N8N decide o que fazer
 * (notificar Slack, criar card no ClickUp, remover de audiência de ads etc).
 */
export const DEAL_CREATED_AUTOMATION_TYPE = "deal-created";
export const DEAL_WON_AUTOMATION_TYPE = "deal-won";
export const DEAL_LOST_AUTOMATION_TYPE = "deal-lost";
export const DEAL_IDLE_AUTOMATION_TYPE = "deal-idle";

/**
 * Categorias controladas exibidas no `<select>` "Categoria" do formulário —
 * as 5 pedidas originalmente pelo produto + as 4 do CRM (Fase 6). Categorias
 * legadas (post-publish, campaign-*, proposal-*) continuam válidas pra
 * automações já cadastradas (ver AUTOMATION_TYPE_VALUES), só não aparecem
 * como opção pra cadastro novo fora daqui — "lead" é a exceção, presente nos
 * dois grupos.
 */
export const AUTOMATION_CATEGORY_OPTIONS: { value: string; label: string }[] = [
  {
    value: SOCIAL_POSTING_AUTOMATION_TYPE,
    label: "Publicação social (Facebook/Instagram)",
  },
  { value: LEAD_NOVO_AUTOMATION_TYPE, label: "Lead" },
  { value: DEAL_CREATED_AUTOMATION_TYPE, label: "CRM · Negócio criado" },
  { value: DEAL_WON_AUTOMATION_TYPE, label: "CRM · Negócio ganho" },
  { value: DEAL_LOST_AUTOMATION_TYPE, label: "CRM · Negócio perdido" },
  { value: DEAL_IDLE_AUTOMATION_TYPE, label: "CRM · Negócio parado" },
  { value: "cobranca", label: "Cobrança" },
  { value: "relatorio", label: "Relatório" },
  { value: "outro", label: "Outro" },
];

/** Descrição fixa exibida no formulário só quando a categoria é `social_posting`. */
export const SOCIAL_POSTING_CATEGORY_DESCRIPTION =
  "Esta automação publica no Facebook e Instagram os conteúdos aprovados e agendados no Calendário Editorial.";

/**
 * Todo valor de `type` aceito na gravação (Zod, validation.ts): os 5
 * canônicos acima + as categorias legadas de outros módulos (campanhas,
 * propostas) que já usam automações cadastradas — nunca remover um valor
 * legado daqui, quebraria a re-edição de automações existentes.
 */
export const AUTOMATION_TYPE_VALUES: string[] = [
  ...AUTOMATION_CATEGORY_OPTIONS.map((o) => o.value),
  POST_PUBLISH_AUTOMATION_TYPE,
  CAMPAIGN_CREATE_AUTOMATION_TYPE,
  CAMPAIGN_ACTIVATE_AUTOMATION_TYPE,
  CAMPAIGN_PAUSE_AUTOMATION_TYPE,
  PROPOSAL_CREATED_AUTOMATION_TYPE,
  PROPOSAL_APPROVED_AUTOMATION_TYPE,
  PROPOSAL_ACCEPTED_AUTOMATION_TYPE,
];

export const AUTOMATION_MODE_OPTIONS: {
  value: Automation["mode"];
  label: string;
}[] = [
  { value: "AGENDADO", label: "Agendado (só rotina automática)" },
  { value: "WEBHOOK", label: "Webhook (só disparo manual)" },
  { value: "HIBRIDO", label: "Híbrido (agendado + manual)" },
];

const MASKED_WEBHOOK_VALUE = "configurado";

/** Oculta a URL real do webhook pra quem não é admin — API nunca devolve o valor completo pra não-admin. */
export function maskAutomationForRole(
  automation: AutomationDTO,
  isAdmin: boolean,
): AutomationDTO {
  if (isAdmin) return automation;
  return {
    ...automation,
    webhookUrl: automation.webhookUrl ? MASKED_WEBHOOK_VALUE : null,
  };
}

export interface AutomationRunDTO extends Omit<
  AutomationRun,
  "runAt" | "payload"
> {
  runAt: string;
}

export interface AutomationDTO extends Omit<
  Automation,
  "createdAt" | "updatedAt" | "deletedAt"
> {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Último registro de execução no sistema (AutomationRun). */
  lastRun: { status: string; runAt: string } | null;
  /** Status da última execução no N8N (quando vinculado a um workflow). */
  n8nStatus: "success" | "error" | "running" | null;
}

export interface AutomationListResult {
  automations: AutomationDTO[];
  n8n: { configured: boolean; connected: boolean };
}

export interface AutomationListFilters {
  q?: string;
  active?: boolean;
}
