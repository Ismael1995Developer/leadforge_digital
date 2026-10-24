/**
 * Perfis de remetente (aliases Hostinger) — Central de E-mails.
 *
 * Registry fechado: nunca From livre da UI. Etapa 6 aplica o endereço no
 * header From via `sender.ts`; SMTP auth continua a caixa principal.
 */

export const EMAIL_SENDER_PROFILES = [
  "CONTACT",
  "UPDATES",
  "FINANCE",
  "NO_REPLY",
  "PROPOSALS",
  "SUPPORT",
] as const;

export type EmailSenderProfile = (typeof EMAIL_SENDER_PROFILES)[number];

/** Labels seguros para UI — nunca o endereço env. */
export const EMAIL_SENDER_PROFILE_LABELS: Record<EmailSenderProfile, string> = {
  CONTACT: "Contato",
  UPDATES: "Atualizações",
  FINANCE: "Financeiro",
  NO_REPLY: "No-reply",
  PROPOSALS: "Propostas",
  SUPPORT: "Suporte",
};

/** Nome amigável no header From (Display-Name). */
export const EMAIL_SENDER_PROFILE_DISPLAY_NAMES: Record<
  EmailSenderProfile,
  string
> = {
  CONTACT: "LeadForge Digital",
  UPDATES: "LeadForge Atualizações",
  FINANCE: "LeadForge Financeiro",
  NO_REPLY: "LeadForge Digital",
  PROPOSALS: "LeadForge Propostas",
  SUPPORT: "LeadForge Suporte",
};

const PROFILE_SET = new Set<string>(EMAIL_SENDER_PROFILES);

export function isEmailSenderProfile(
  value: string,
): value is EmailSenderProfile {
  return PROFILE_SET.has(value);
}

export function parseEmailSenderProfile(
  value: string,
): EmailSenderProfile | null {
  return isEmailSenderProfile(value) ? value : null;
}

/** Env por perfil — só server-side. */
const ALIAS_ENV: Record<EmailSenderProfile, string> = {
  CONTACT: "EMAIL_ALIAS_CONTACT",
  UPDATES: "EMAIL_ALIAS_UPDATES",
  FINANCE: "EMAIL_ALIAS_FINANCE",
  NO_REPLY: "EMAIL_ALIAS_NO_REPLY",
  PROPOSALS: "EMAIL_ALIAS_PROPOSALS",
  SUPPORT: "EMAIL_ALIAS_SUPPORT",
};

export interface ResolvedSenderAlias {
  profile: EmailSenderProfile;
  /** Endereço efetivo (alias ou fallback EMAIL_FROM). Nunca expor ao browser. */
  address: string;
  /** true se veio de EMAIL_ALIAS_*; false = caiu no EMAIL_FROM / default. */
  fromAliasEnv: boolean;
}

/**
 * Resolve o endereço do perfil. Profile desconhecido → lança.
 * Fallback: `EMAIL_FROM` → `contato@leadforgedigital.com.br`.
 *
 * Só chamar no servidor. Não exportar endereço via API pública.
 */
export function resolveSenderAliasAddress(
  profile: EmailSenderProfile,
  env: Record<string, string | undefined> = process.env,
): ResolvedSenderAlias {
  if (!isEmailSenderProfile(profile)) {
    throw new Error(`Perfil de remetente desconhecido: ${String(profile)}`);
  }
  const raw = env[ALIAS_ENV[profile]]?.trim();
  if (raw) {
    if (/[\r\n\u0000]/.test(raw)) {
      throw new Error("Alias de remetente inválido.");
    }
    return { profile, address: raw, fromAliasEnv: true };
  }
  const fallback = env.EMAIL_FROM?.trim() || "contato@leadforgedigital.com.br";
  if (/[\r\n\u0000]/.test(fallback)) {
    throw new Error("EMAIL_FROM inválido.");
  }
  return { profile, address: fallback, fromAliasEnv: false };
}

/** Remove CR/LF e aspas que quebrariam o header From. */
export function sanitizeFromDisplayName(name: string): string {
  return name
    .replace(/[\r\n\u0000"]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export interface FormatSenderFromInput {
  profile: EmailSenderProfile;
  /** Nome legado de EMAIL_FROM_NAME / config — usado só no fallback sem alias. */
  fallbackDisplayName?: string;
  env?: Record<string, string | undefined>;
}

/**
 * Monta `"Nome" <addr>` para o header From. Nunca envelope.
 */
export function formatSenderFromHeader(input: FormatSenderFromInput): {
  from: string;
  address: string;
  displayName: string;
  fromAliasEnv: boolean;
} {
  const resolved = resolveSenderAliasAddress(input.profile, input.env);
  const rawName = resolved.fromAliasEnv
    ? EMAIL_SENDER_PROFILE_DISPLAY_NAMES[input.profile]
    : input.fallbackDisplayName?.trim() ||
      EMAIL_SENDER_PROFILE_DISPLAY_NAMES[input.profile];
  const displayName = sanitizeFromDisplayName(rawName) || "LeadForge Digital";
  return {
    from: `${displayName} <${resolved.address}>`,
    address: resolved.address,
    displayName,
    fromAliasEnv: resolved.fromAliasEnv,
  };
}

/** Lista pública para UI: só id + label. */
export function listSenderProfileLabels(): {
  profile: EmailSenderProfile;
  label: string;
}[] {
  return EMAIL_SENDER_PROFILES.map((profile) => ({
    profile,
    label: EMAIL_SENDER_PROFILE_LABELS[profile],
  }));
}
