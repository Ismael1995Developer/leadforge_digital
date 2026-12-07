/**
 * Tipos do módulo Central de Templates — LeadForge OS Fase 3, estendido na
 * CRM Fase 3 (mensagens rápidas comerciais, §5) — mesmo modelo, mesma tela.
 */

import type { MessageTemplate } from "@prisma/client";

/**
 * Categorias sugeridas (campo é texto livre — estas só preenchem o
 * seletor). Primeiras 9: vocabulário comercial do funil (briefing §5).
 * Resto: categorias legadas de outros canais (e-mail, onboarding...).
 */
export const TEMPLATE_CATEGORIES = [
  "Primeiro contato",
  "Prospecção",
  "Diagnóstico",
  "Envio de proposta",
  "Follow-up",
  "Agendamento",
  "Cobrança de retorno",
  "Pós-venda",
  "Encerramento respeitoso",
  "Boas-vindas",
  "Cobrança",
  "Proposta",
  "Reativação",
  "Onboarding",
  "Agradecimento",
  "Outro",
];

export const TEMPLATE_CHANNELS = ["WhatsApp", "E-mail", "Instagram"];

/** Variáveis suportadas na substituição (briefing §5) — chave e rótulo pro seletor de inserção. */
export const TEMPLATE_VARIABLES = [
  { key: "nome", label: "Nome do contato" },
  { key: "empresa", label: "Nome da empresa" },
  { key: "servico", label: "Serviço de interesse" },
  { key: "responsavel", label: "Responsável comercial" },
  { key: "data", label: "Data de hoje" },
  { key: "horario", label: "Horário atual" },
  { key: "link_proposta", label: "Link da proposta" },
  { key: "link_agendamento", label: "Link de agendamento" },
] as const;
export type TemplateVariableKey = (typeof TEMPLATE_VARIABLES)[number]["key"];

export interface TemplateDTO extends Omit<
  MessageTemplate,
  "createdAt" | "updatedAt" | "deletedAt"
> {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TemplateListFilters {
  q?: string;
  category?: string;
  channel?: string;
  favoriteOnly?: boolean;
  includeInactive?: boolean;
  sort?: "recent" | "usage" | "az";
}
