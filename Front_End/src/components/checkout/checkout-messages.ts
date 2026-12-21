/**
 * Mensagens objetivas do checkout do LegisPro (Feature-036), por código do
 * servidor — nunca "Não foi possível contratar agora" para tudo.
 */

export const MASTER_MESSAGE =
  "Você está na conta Master. O Master não contrata em nome do cliente: use a Gestão SaaS para acompanhar a organização.";

export interface ApiFailure {
  status: number;
  code?: string;
  error?: string;
  retryAfterSeconds?: number | null;
}

/** Texto para a tela a partir da resposta de erro de uma API do checkout. */
export function checkoutErrorMessage(failure: ApiFailure): string {
  if (failure.code === "ACCOUNT_BLOCKED") return MASTER_MESSAGE;
  if (failure.code === "TWO_FACTOR_REQUIRED") {
    return "Esta organização já pagou antes: para contratar de novo, ative a verificação em duas etapas em Segurança da conta.";
  }
  if (failure.code === "EMAIL_NOT_VERIFIED") {
    return "Confirme o seu e-mail com o código que enviamos antes de pagar.";
  }
  if (failure.code === "DADOS_CADASTRAIS_PENDENTES") {
    return "Complete seus dados para concluir a assinatura.";
  }
  if (failure.code?.startsWith("TURNSTILE_") && failure.error) {
    return failure.error;
  }
  if (failure.status === 409) {
    return "O valor mudou ou você já tem uma assinatura deste produto. Atualizamos a cotação: confira e confirme de novo.";
  }
  if (failure.status === 429) {
    const wait = failure.retryAfterSeconds;
    return wait
      ? `Muitas tentativas. Tente de novo em ${Math.ceil(wait)} s.`
      : "Muitas tentativas. Tente de novo em instantes.";
  }
  if (failure.status === 0) {
    return "Sem conexão com o servidor. Confira a internet e tente de novo.";
  }
  if (failure.status === 400 && failure.error) return failure.error;
  return failure.error ?? "Algo não saiu como esperado. Tente de novo.";
}
