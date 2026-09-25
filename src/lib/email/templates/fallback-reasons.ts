/**
 * Motivos de fallback para CODE_RENDERER — sem PII / sem conteúdo de template.
 * Etapa 9C.
 */

export const TEMPLATE_FALLBACK_REASONS = [
  "OVERRIDE_NOT_FOUND",
  "OVERRIDE_INACTIVE",
  "INVALID_TEMPLATE",
  "INTERPOLATION_ERROR",
  "SANITIZATION_ERROR",
  "RESOLUTION_ERROR",
] as const;

export type TemplateFallbackReason = (typeof TEMPLATE_FALLBACK_REASONS)[number];

/** NOT_FOUND / INACTIVE são esperados — sem warning. */
export function isQuietTemplateFallback(
  reason: TemplateFallbackReason | undefined,
): boolean {
  return reason === "OVERRIDE_NOT_FOUND" || reason === "OVERRIDE_INACTIVE";
}

/**
 * Classifica erro de render/interpolação/sanitização.
 * Usa só a mensagem técnica — nunca body/subject/PII.
 */
export function classifyTemplateFallbackError(
  err: unknown,
): TemplateFallbackReason {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (/fragmento|sanitiz|script|iframe|html completo/.test(msg)) {
    return "SANITIZATION_ERROR";
  }
  if (
    /interpol|variável|não permitida|href|url|assunto|controle|placeholder/.test(
      msg,
    )
  ) {
    return "INTERPOLATION_ERROR";
  }
  if (/inválid|template|vazio|obrigatório/.test(msg)) {
    return "INVALID_TEMPLATE";
  }
  return "RESOLUTION_ERROR";
}
