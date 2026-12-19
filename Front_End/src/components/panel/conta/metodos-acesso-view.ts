import type { AccessMethodsView } from "@backend/lib/auth/social/account";
import type { SocialAccountReturnPath } from "@backend/lib/auth/social/account-intent";

/**
 * Feature-076.6/076.7: o cartão de métodos de acesso só aparece quando há algo
 * a fazer com provedor externo (provedor ligado para vincular, provedor já
 * vinculado, ou conta sem senha). Com os provedores desligados e a conta só
 * com senha, a tela fica como antes. Mesma regra no Flow e no cadastro.
 */
export function showAccessMethods(
  m: AccessMethodsView | null | undefined,
): m is AccessMethodsView {
  return (
    !!m &&
    m.eligible &&
    (m.linkable.length > 0 ||
      m.identities.length > 0 ||
      m.pendingLink !== null ||
      !m.hasPassword)
  );
}

/** Reautenticação do 2FA pelo provedor (conta sem senha), ou `null`. */
export function securityReauth(
  m: AccessMethodsView | null | undefined,
  returnTo: SocialAccountReturnPath,
) {
  const identity = m?.identities.find((i) => i.providerEnabled);
  return identity
    ? {
        provider: identity.provider,
        label: identity.label,
        done: m?.reauthenticated ?? false,
        returnTo,
      }
    : null;
}
