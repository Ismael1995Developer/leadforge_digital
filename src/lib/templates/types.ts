/**
 * Tipos do módulo Central de Templates — LeadForge OS Fase 3.
 */

import type { MessageTemplate } from "@prisma/client";

/** Categorias sugeridas (campo é texto livre — estas só preenchem o seletor). */
export const TEMPLATE_CATEGORIES = [
  "Boas-vindas",
  "Follow-up",
  "Cobrança",
  "Proposta",
  "Reativação",
  "Onboarding",
  "Agradecimento",
  "Outro",
];

export const TEMPLATE_CHANNELS = ["WhatsApp", "E-mail", "Instagram"];

export interface TemplateDTO
  extends Omit<MessageTemplate, "createdAt" | "updatedAt" | "deletedAt"> {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TemplateListFilters {
  q?: string;
  category?: string;
  channel?: string;
}
