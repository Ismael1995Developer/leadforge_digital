/**
 * Registry de finalidades de destinatário PRINCIPAL funcional (Etapa 12).
 *
 * Distinto de EmailCopyRecipient (CC) e de EMAIL_EVENTS (eventKeys de envio).
 * `purpose` no banco é string validada por este registry — sem enum Prisma.
 */

export const EMAIL_FUNCTIONAL_PURPOSES = [
  "FINANCE",
  "PROPOSALS",
  "CONTRACTS",
] as const;

export type EmailFunctionalPurpose = (typeof EMAIL_FUNCTIONAL_PURPOSES)[number];

export type EmailFunctionalPurposeStatus = "AVAILABLE" | "RESERVED";

export interface EmailFunctionalPurposeMeta {
  status: EmailFunctionalPurposeStatus;
  label: string;
  description: string;
  /**
   * true = pode gravar override e `resolveClientPrimaryEmail` usa o recipient.
   * false = registry existe para evolução; PUT ativo e override de TO bloqueados.
   */
  primaryOverrideAllowed: boolean;
  /** Motivo quando RESERVED / override bloqueado (UI + API). */
  blockedNote?: string;
}

export const EMAIL_FUNCTIONAL_PURPOSE_META: Record<
  EmailFunctionalPurpose,
  EmailFunctionalPurposeMeta
> = {
  FINANCE: {
    status: "AVAILABLE",
    label: "Financeiro",
    description:
      "Cobranças e comunicações financeiras (ex.: billing.charge_issued).",
    primaryOverrideAllowed: true,
  },
  PROPOSALS: {
    status: "RESERVED",
    label: "Propostas",
    description:
      "Reservado. O e-mail de proposta inclui link com poder de aceitar/recusar.",
    primaryOverrideAllowed: false,
    blockedNote:
      "Não configurável nesta etapa por envolver link de ação (aceitar/recusar proposta). O TO continua sendo o e-mail do cadastro do Client.",
  },
  CONTRACTS: {
    status: "RESERVED",
    label: "Contratos",
    description:
      "Reservado. O e-mail de contrato inclui link de assinatura; o signatário deve ser identidade explícita no futuro, não só um e-mail configurável.",
    primaryOverrideAllowed: false,
    blockedNote:
      "Não configurável nesta etapa por envolver link de ação (assinatura). O TO continua com a regra atual do domínio de contratos.",
  },
};

const PURPOSE_SET = new Set<string>(EMAIL_FUNCTIONAL_PURPOSES);

export function isEmailFunctionalPurpose(
  value: string,
): value is EmailFunctionalPurpose {
  return PURPOSE_SET.has(value);
}

export function parseEmailFunctionalPurpose(
  value: string,
): EmailFunctionalPurpose | null {
  return isEmailFunctionalPurpose(value) ? value : null;
}

export function isPrimaryOverrideAllowed(
  purpose: EmailFunctionalPurpose,
): boolean {
  return EMAIL_FUNCTIONAL_PURPOSE_META[purpose].primaryOverrideAllowed;
}

export function listEmailFunctionalPurposes(): Array<{
  purpose: EmailFunctionalPurpose;
  meta: EmailFunctionalPurposeMeta;
}> {
  return EMAIL_FUNCTIONAL_PURPOSES.map((purpose) => ({
    purpose,
    meta: EMAIL_FUNCTIONAL_PURPOSE_META[purpose],
  }));
}
