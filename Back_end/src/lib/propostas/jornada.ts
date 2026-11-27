/**
 * Rótulo derivado da proposta de lead (Feature-062). Não é status novo:
 * lê o que a proposta, a cobrança e o cadastro já dizem.
 */

export type ProposalJourneyLabel =
  | "Enviada"
  | "Aguardando aceite"
  | "Aguardando pagamento"
  | "Pagamento confirmado"
  | "Cadastro pendente"
  | "Cliente convertido"
  | "Onboarding iniciado";

export function proposalJourneyLabel(input: {
  status: string;
  hasClient: boolean;
  invoicePaid: boolean;
  registrationIssued: boolean;
  registrationCompleted: boolean;
  onboardingStarted: boolean;
}): ProposalJourneyLabel | null {
  if (input.status === "DRAFT" || input.status === "SENT") return "Enviada";
  if (input.status === "VIEWED") return "Aguardando aceite";
  if (input.status !== "ACCEPTED" && input.status !== "COMPLETED") return null;
  if (!input.invoicePaid) return "Aguardando pagamento";
  if (!input.hasClient) {
    return input.registrationIssued && !input.registrationCompleted
      ? "Cadastro pendente"
      : "Pagamento confirmado";
  }
  if (input.onboardingStarted) return "Onboarding iniciado";
  return "Cliente convertido";
}
