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

export interface AutomationRunDTO
  extends Omit<AutomationRun, "runAt" | "payload"> {
  runAt: string;
}

export interface AutomationDTO
  extends Omit<Automation, "createdAt" | "updatedAt" | "deletedAt"> {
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
