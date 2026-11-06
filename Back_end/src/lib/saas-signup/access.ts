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
