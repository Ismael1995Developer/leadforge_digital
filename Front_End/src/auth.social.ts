/**
 * Feature-076 — provedores Google e Microsoft do Auth.js, montados a partir do
 * registro puro (`@backend/lib/auth/social/providers`). Desligados por padrão:
 * sem flag e credenciais, a lista sai vazia.
 *
 * 076.1: ainda NÃO entra em `auth.ts`. A ligação, o callback `signIn` que gera
 * o ticket e o `Credentials` `social-ticket` são da 076.4.
 *
 * Por que cada opção existe (spike da 076.1, `auth.social.contract.test.ts`):
 * - `checks`: o padrão do Auth.js para provedor OIDC é só `["pkce"]`. Sem
 *   declarar, `state` e `nonce` não seriam conferidos;
 * - `scope` e `profile`: o padrão da Microsoft pede `User.Read` e baixa a foto
 *   no Microsoft Graph com o access token. Aqui só `openid profile email`, e o
 *   perfil sai dos claims já conferidos, sem chamada extra;
 * - `issuer` da Microsoft fixo em `common` (decisão do dono): contas pessoais
 *   e corporativas. O `@auth/core` refaz o discovery pelo `tid` do token e
 *   confere o `iss` do tenant real;
 * - `prompt=select_account`: a pessoa escolhe a conta, sem entrar calada numa
 *   sessão do provedor que não é a dela;
 * - assinatura do id_token: o Auth.js não confere no fluxo por código. O
 *   `signIn` da 076.4 chama `socialIdentityFromAccount`, que confere a
 *   assinatura com as chaves públicas do provedor (`jose`) e só então monta a
 *   identidade, a partir dos claims verificados.
 */

import Google from "next-auth/providers/google";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import type { Provider } from "next-auth/providers";

import {
  remoteJwks,
  verifiedSocialIdentity,
  type JwksResolver,
  type VerifiedIdTokenResult,
} from "@backend/lib/auth/social/id-token";
import {
  enabledSocialProviders,
  socialProviderByAuthjsId,
} from "@backend/lib/auth/social/providers";

export const SOCIAL_CHECKS: ("pkce" | "state" | "nonce")[] = [
  "pkce",
  "state",
  "nonce",
];

export const MICROSOFT_COMMON_ISSUER =
  "https://login.microsoftonline.com/common/v2.0";

/** Perfil mínimo dos claims do id_token. A identidade de verdade é
 * `(iss, sub)`, montada depois por `socialIdentityFromClaims`. */
function minimalProfile(profile: {
  sub?: unknown;
  name?: unknown;
  email?: unknown;
}) {
  return {
    id: String(profile.sub ?? ""),
    name: typeof profile.name === "string" ? profile.name : null,
    email: typeof profile.email === "string" ? profile.email : null,
    image: null,
  };
}

export function buildSocialProviders(
  env: Record<string, string | undefined> = process.env,
): Provider[] {
  return enabledSocialProviders(env).map(
    ({ definition, clientId, clientSecret }) => {
      const base = {
        clientId,
        clientSecret,
        checks: [...SOCIAL_CHECKS],
        allowDangerousEmailAccountLinking: false,
        profile: minimalProfile,
      };
      if (definition.key === "google") {
        return Google({
          ...base,
          authorization: {
            params: { scope: "openid email profile", prompt: "select_account" },
          },
        });
      }
      return MicrosoftEntraID({
        ...base,
        issuer: MICROSOFT_COMMON_ISSUER,
        authorization: {
          params: { scope: "openid profile email", prompt: "select_account" },
        },
      });
    },
  );
}

/**
 * Identidade do provedor a partir do `account` que o Auth.js entrega ao
 * callback `signIn`: confere a assinatura do `id_token` e monta a identidade
 * dos claims verificados. Provedor desligado ou desconhecido recusa.
 */
export async function socialIdentityFromAccount(
  account: { provider?: string; id_token?: unknown } | null | undefined,
  env: Record<string, string | undefined> = process.env,
  jwks: JwksResolver = remoteJwks,
): Promise<VerifiedIdTokenResult | { ok: false; reason: "provider_disabled" }> {
  const definition = socialProviderByAuthjsId(account?.provider);
  const enabled = enabledSocialProviders(env).find(
    (p) => p.definition.key === definition?.key,
  );
  if (!definition || !enabled)
    return { ok: false, reason: "provider_disabled" };
  return verifiedSocialIdentity(
    definition.key,
    account?.id_token,
    enabled.clientId,
    jwks,
  );
}
