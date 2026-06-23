/**
 * Tipos do módulo Automações (integração N8N) — LeadForge OS Fase 5.
 */

import type { Automation, AutomationRun } from "@prisma/client";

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
