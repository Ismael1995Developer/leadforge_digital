/**
 * Substituição de variáveis {{chave}} em templates de mensagem — CRM Fase 3
 * (§5). Puro, sem I/O: quem chama já resolveu os valores (nome do contato,
 * empresa, serviço...).
 */

import { TEMPLATE_VARIABLES, type TemplateVariableKey } from "./types";

export type TemplateVariables = Partial<Record<TemplateVariableKey, string>>;

/** Data de hoje em pt-BR (dd/mm/aaaa) — usada como valor padrão de `{{data}}`. */
export function todayLabel(): string {
  return new Date().toLocaleDateString("pt-BR");
}

/** Horário atual em pt-BR (HH:MM) — usado como valor padrão de `{{horario}}`. */
export function nowLabel(): string {
  return new Date().toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Troca cada `{{chave}}` presente em `variables` pelo valor correspondente.
 * Chaves sem valor (undefined/"") ficam como o placeholder literal — assim
 * quem está editando a mensagem enxerga o que ainda falta preencher, em vez
 * de sumir um trecho silenciosamente.
 */
export function renderTemplate(
  body: string,
  variables: TemplateVariables,
): string {
  return TEMPLATE_VARIABLES.reduce((text, { key }) => {
    const value = variables[key];
    if (!value) return text;
    return text.replaceAll(`{{${key}}}`, value);
  }, body);
}
