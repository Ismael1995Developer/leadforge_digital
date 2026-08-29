/**
 * Resolução determinística de `{{categoria.campo}}` em texto de template —
 * função central única (§7 do briefing), reaproveitada por Checklist e
 * Reunião em vez de um resolver por módulo. Sem IA, sem `eval`/`Function`,
 * sem navegação de propriedade: cada chave é um lookup direto no
 * `TEMPLATE_VARIABLE_MAP` (registry.ts) — só existe o que está
 * explicitamente cadastrado lá.
 */

import {
  TEMPLATE_VARIABLE_MAP,
  availableCategories,
  type TemplateVariableContext,
} from "./registry";

export type VariableResolutionErrorCode =
  | "unknown_variable"
  | "category_unavailable"
  | "value_unavailable";

export interface VariableResolutionError {
  code: VariableResolutionErrorCode;
  /** Placeholder literal como apareceu no texto, ex.: "{{task.titel}}". */
  placeholder: string;
  /** Mensagem amigável, pronta pra exibir — nunca inclui o `context` inteiro. */
  message: string;
}

export type ResolveResult =
  | { ok: true; text: string }
  | { ok: false; errors: VariableResolutionError[] };

// Só aceita chave.chave (letras/números/_), nunca chaves aninhadas demais nem
// caracteres de path arbitrário — mas a allowlist de verdade é o Map abaixo;
// isto só evita casar coisas como `{{ }}` vazio ou `{{a b}}`.
const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

/**
 * Troca cada `{{categoria.campo}}` presente em `text` pelo valor resolvido a
 * partir de `context`. Nunca lança — erros vêm coletados em `errors` (todos,
 * não só o primeiro), pra quem chama decidir o que fazer (bloquear salvar,
 * mostrar preview, etc.). Nunca substitui por string vazia silenciosamente:
 * toda falha vira uma entrada em `errors`, e o texto original não muda.
 */
export function resolveTemplateVariables(
  text: string,
  context: TemplateVariableContext,
): ResolveResult {
  const errors: VariableResolutionError[] = [];
  const available = availableCategories(context);

  const resolved = text.replace(
    PLACEHOLDER_RE,
    (placeholder, rawKey: string) => {
      const entry = TEMPLATE_VARIABLE_MAP.get(rawKey);
      if (!entry) {
        errors.push({
          code: "unknown_variable",
          placeholder,
          message: `Variável desconhecida: ${rawKey}`,
        });
        return placeholder;
      }
      if (!available.has(entry.category)) {
        errors.push({
          code: "category_unavailable",
          placeholder,
          message: `"${rawKey}" não está disponível neste tipo de modelo.`,
        });
        return placeholder;
      }
      const value = entry.get(context);
      if (value == null) {
        errors.push({
          code: "value_unavailable",
          placeholder,
          message: `"${rawKey}" (${entry.label}) ainda não tem valor disponível.`,
        });
        return placeholder;
      }
      return value;
    },
  );

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, text: resolved };
}

/** true se `text` não contém nenhum placeholder `{{...}}` — atalho pra quem
 *  quer pular a resolução inteira em texto que nunca teve variável (mesmo
 *  comportamento de hoje, byte a byte, §10 compatibilidade). */
export function hasTemplateVariables(text: string): boolean {
  PLACEHOLDER_RE.lastIndex = 0;
  return PLACEHOLDER_RE.test(text);
}
