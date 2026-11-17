/**
 * Antifraude da indicação (Feature-038.1). Funções PURAS: o repositório junta
 * os fatos (e-mails de quem indica, contagem recente, organização) e esta regra
 * decide. Tudo roda no servidor; nada vem do navegador além do código.
 */

export const REJECT_REASONS = [
  "SELF_REFERRAL",
  "SAME_ORGANIZATION",
  "CODE_INACTIVE",
  "PROGRAM_INACTIVE",
  "RATE_LIMITED",
  "REFERRER_LIMIT",
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

/** Atribuições novas por código nas últimas 24 h antes de segurar o excesso. */
export const MAX_ATTRIBUTIONS_PER_CODE_PER_DAY = 25;

/**
 * Forma comparável do e-mail: minúsculas, sem `+etiqueta` e, em Gmail, sem
 * pontos — `a.b+x@gmail.com` e `ab@gmail.com` são a mesma caixa.
 */
export function canonicalEmail(email: string): string {
  const [localRaw, domainRaw] = email.trim().toLowerCase().split("@");
  if (!domainRaw) return email.trim().toLowerCase();
  const domain = domainRaw === "googlemail.com" ? "gmail.com" : domainRaw;
  let local = localRaw.split("+")[0];
  if (domain === "gmail.com") local = local.replaceAll(".", "");
  return `${local}@${domain}`;
}

export interface AttributionFacts {
  codeActive: boolean;
  programActive: boolean;
  /** E-mails das pessoas da organização que indica (vazio para afiliado externo). */
  referrerEmails: readonly string[];
  /** E-mail do afiliado externo (código `AFFILIATE`), quando houver. */
  affiliateEmail?: string | null;
  referredEmail: string;
  /** A organização indicada é a mesma de quem indica (conferida na provisão). */
  sameOrganization?: boolean;
  /** Atribuições deste código nas últimas 24 h. */
  recentForCode: number;
}

/** Devolve o motivo da recusa ou `null` quando a indicação vale. */
export function evaluateAttribution(
  facts: AttributionFacts,
): RejectReason | null {
  if (!facts.codeActive) return "CODE_INACTIVE";
  if (!facts.programActive) return "PROGRAM_INACTIVE";
  const referred = canonicalEmail(facts.referredEmail);
  const own = [...facts.referrerEmails, facts.affiliateEmail ?? ""]
    .filter(Boolean)
    .map(canonicalEmail);
  if (own.includes(referred)) return "SELF_REFERRAL";
  if (facts.sameOrganization) return "SAME_ORGANIZATION";
  if (facts.recentForCode >= MAX_ATTRIBUTIONS_PER_CODE_PER_DAY) {
    return "RATE_LIMITED";
  }
  return null;
}
