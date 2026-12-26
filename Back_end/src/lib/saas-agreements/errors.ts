/** Recusas dos convênios (Feature-078), com a mensagem para o cliente. */

export type AgreementRefusal =
  | "NOT_FOUND"
  | "PAUSED"
  | "ENDED"
  | "NOT_STARTED"
  | "EXPIRED"
  | "LIMIT_REACHED"
  | "NO_TRIAL"
  | "NO_DISCOUNT"
  | "NAME_REQUIRED"
  | "OAB_REQUIRED"
  | "OAB_INVALID"
  | "UF_NOT_ACCEPTED"
  | "CPF_INVALID"
  | "ALREADY_USED"
  | "ALREADY_JOINED"
  | "NEW_ONLY"
  | "TRIAL_CEILING"
  | "UNAVAILABLE"
  | "RATE_LIMITED";

export const AGREEMENT_REFUSAL_MESSAGE: Record<AgreementRefusal, string> = {
  NOT_FOUND: "Convênio não encontrado. Confira o código.",
  PAUSED: "Este convênio não está recebendo novas adesões agora.",
  ENDED: "Este convênio foi encerrado.",
  NOT_STARTED: "Este convênio ainda não começou.",
  EXPIRED: "Este convênio venceu.",
  LIMIT_REACHED: "Este convênio atingiu o limite de adesões.",
  NO_TRIAL: "Este convênio não inclui dias grátis. Use o código ao assinar.",
  NO_DISCOUNT: "Este convênio vale para o teste grátis, não para desconto.",
  NAME_REQUIRED: "Informe o seu nome completo.",
  OAB_REQUIRED: "Informe o número e a UF da sua OAB.",
  OAB_INVALID: "Número da OAB inválido. Digite só os números da inscrição.",
  UF_NOT_ACCEPTED: "Este convênio não vale para a UF informada.",
  CPF_INVALID: "CPF inválido.",
  // Neutra: não diz de quem é nem qual dado coincidiu.
  ALREADY_USED:
    "Estes dados já foram usados neste convênio. Se você não reconhece o uso, fale com o suporte.",
  ALREADY_JOINED: "Esta conta já aderiu a um convênio.",
  NEW_ONLY: "Este convênio vale só para novos clientes do LegisPro.",
  TRIAL_CEILING:
    "Os dias grátis deste convênio não estão disponíveis agora. Nada foi criado nem cobrado. Fale com o suporte ou siga com o teste padrão.",
  UNAVAILABLE:
    "Não foi possível validar o convênio agora. Nada foi criado nem cobrado. Tente de novo mais tarde.",
  RATE_LIMITED: "Muitas tentativas. Aguarde alguns minutos e tente de novo.",
};

export class AgreementError extends Error {
  readonly status: number;

  constructor(readonly reason: AgreementRefusal) {
    super(AGREEMENT_REFUSAL_MESSAGE[reason]);
    this.name = "AgreementError";
    this.status =
      reason === "RATE_LIMITED" ? 429 : reason === "UNAVAILABLE" ? 503 : 409;
  }
}
