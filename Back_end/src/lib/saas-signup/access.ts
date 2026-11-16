/** Flag de servidor. Ausente ou qualquer outro valor mantém o cadastro fechado. */
export function publicSignupEnabled(): boolean {
  const value = process.env.SAAS_PUBLIC_SIGNUP?.trim().toLowerCase();
  return value === "1" || value === "true";
}

/**
 * O login trata Turnstile ausente como no-op. O cadastro público não:
 * sem segredo, a rota ligada recusa em vez de abrir conta.
 */
export function signupTurnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
}

export const SIGNUP_ACK = { ok: true } as const;

export const SIGNUP_RATE_MESSAGE =
  "Muitas tentativas. Tente novamente mais tarde.";

export const SIGNUP_REFUSED_MESSAGE = "Não foi possível concluir o cadastro.";

/**
 * Recusa do Turnstile com o que fazer (Feature-036), em vez de
 * `SIGNUP_REFUSED_MESSAGE` para tudo. `code` orienta a tela: `TURNSTILE_EXPIRED`
 * e `TURNSTILE_INVALID` pedem nova verificação; `TURNSTILE_UNAVAILABLE`, tentar
 * de novo em instantes. Nada disso revela se a conta existe.
 */
export function turnstileRefusal(
  reason: "missing" | "expired" | "invalid" | "hostname" | "unavailable",
): { code: string; error: string } {
  switch (reason) {
    case "expired":
      return {
        code: "TURNSTILE_EXPIRED",
        error: "A verificação de segurança expirou. Confirme de novo e envie.",
      };
    case "unavailable":
      return {
        code: "TURNSTILE_UNAVAILABLE",
        error:
          "A verificação de segurança não respondeu agora. Tente de novo em instantes.",
      };
    default:
      return {
        code: "TURNSTILE_INVALID",
        error:
          "Não conseguimos confirmar a verificação de segurança. Confirme de novo e envie.",
      };
  }
}
