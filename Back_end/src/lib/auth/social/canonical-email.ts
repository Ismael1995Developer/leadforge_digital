/**
 * Feature-076 — e-mail canônico do registro contra teste repetido. Módulo PURO.
 *
 * Uso ÚNICO: calcular o digest de `SaasTrialClaim` (076.3). Nunca serve para
 * achar, juntar ou vincular conta: a conta é sempre `(issuer, subject)` ou o
 * e-mail exato. Regras (§7.4): minúsculas, sem `+tag` em qualquer domínio; no
 * Gmail, sem pontos e com `googlemail.com` unificado em `gmail.com`.
 * Falso positivo aceito: endereços distintos que só diferem por `+tag`.
 */

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/** E-mail canônico, ou `null` se o valor não tiver forma de e-mail. */
export function canonicalEmailForTrial(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  const at = value.lastIndexOf("@");
  if (at <= 0 || at === value.length - 1 || /\s/.test(value)) return null;

  let local = value.slice(0, at);
  let domain = value.slice(at + 1).replace(/\.+$/, "");
  if (!domain.includes(".") || domain.includes("@")) return null;

  const plus = local.indexOf("+");
  if (plus === 0) return null;
  if (plus > 0) local = local.slice(0, plus);

  if (GMAIL_DOMAINS.has(domain)) {
    domain = "gmail.com";
    local = local.replace(/\./g, "");
  }
  return local ? `${local}@${domain}` : null;
}
