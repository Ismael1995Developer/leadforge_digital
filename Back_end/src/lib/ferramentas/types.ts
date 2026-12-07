/**
 * Tipos do módulo Ferramentas/Assinaturas — LeadForge OS Fase 4.
 */

import type { Tool, ToolCycle } from "@prisma/client";

export type { ToolCycle };

export const TOOL_CYCLES: ToolCycle[] = ["MONTHLY", "YEARLY"];

export const TOOL_CYCLE_LABELS: Record<ToolCycle, string> = {
  MONTHLY: "Mensal",
  YEARLY: "Anual",
};

/** Categorias sugeridas (campo é texto livre). */
export const TOOL_CATEGORIES = [
  "IA",
  "Design",
  "Infra",
  "Domínio",
  "Automação",
  "Marketing",
  "Outro",
];

export interface ToolDTO extends Omit<
  Tool,
  "cost" | "createdAt" | "updatedAt" | "deletedAt"
> {
  cost: number;
  /** Custo normalizado para o mês (anual = cost/12). */
  monthlyCost: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  clientName?: string | null;
  /** Nome do cartão vinculado (espaço Particular — ver lib/cartoes). */
  creditCardName?: string | null;
}

export interface ToolListFilters {
  q?: string;
  category?: string;
  activeOnly?: boolean;
}

export interface ToolStats {
  monthlyTotal: number;
  yearlyTotal: number;
  count: number;
}
