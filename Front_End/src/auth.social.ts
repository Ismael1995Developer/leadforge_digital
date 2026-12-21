/**
 * Feature-076 — provedores Google e Microsoft do Auth.js, montados a partir do
 * registro puro (`@backend/lib/auth/social/providers`). Desligados por padrão:
 * sem flag e credenciais, a lista sai vazia.
 *
 * 076.4: ligado em `auth.ts`. O callback `signIn` grava um ticket e devolve um
 * redirect (nunca sessão); o `Credentials` `social-ticket` consome o ticket.
 * Cookies do fluxo passam pelo contexto da requisição
 * (`withSocialAuthContext`), porque o `signIn` do Auth.js não recebe a
 * requisição nem a resposta.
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

import { AsyncLocalStorage } from "node:async_hooks";

import Credentials from "next-auth/providers/credentials";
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
import {
  SOCIAL_NEXT_COOKIE_BASE,
  SOCIAL_REDIRECT,
  socialCookieName,
  socialNoticeRedirect,
} from "@backend/lib/auth/social/cookies";
import {
  authorizeSocialTicket,
  handleSocialCallback,
} from "@backend/lib/auth/social/flow";
import { logWarn } from "@backend/lib/observability/logger";
import { trustedClientIp } from "@backend/lib/public-origin";
import { resolveClientIp } from "@backend/lib/security/client-ip";
import { TRUST_COOKIE } from "@backend/lib/2fa/trusted-device";
import { readCookieHeader } from "@backend/lib/auth/social/cookies";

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

// ------------------------------------------------- contexto da requisição --

interface SocialAuthContext {
  request: Request;
  /** `Set-Cookie` a acrescentar na resposta do Auth.js. */
  setCookies: string[];
}

const socialAuthContext = new AsyncLocalStorage<SocialAuthContext>();

/**
 * Envolve um handler do Auth.js (`GET`/`POST` de `/api/auth/[...nextauth]`):
 * guarda a requisição para o `signIn` e o `social-ticket` lerem os cookies do
 * fluxo e acrescenta na resposta os cookies que eles pediram.
 */
export function withSocialAuthContext<R extends Request, A extends unknown[]>(
  handler: (request: R, ...rest: A) => Promise<Response>,
): (request: R, ...rest: A) => Promise<Response> {
  return async (request, ...rest) => {
    const context: SocialAuthContext = { request, setCookies: [] };
    const response = await socialAuthContext.run(context, () =>
      handler(request, ...rest),
    );
    if (context.setCookies.length === 0) return response;
    const headers = new Headers(response.headers);
    for (const cookie of context.setCookies)
      headers.append("set-cookie", cookie);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}

function origin(request: Request | undefined) {
  return {
    ip: request ? resolveClientIp(request.headers) : null,
    userAgent: request?.headers.get("user-agent") ?? null,
  };
}

/**
 * Callback `signIn` do Auth.js. Credenciais seguem como antes (`true`). Para
 * Google e Microsoft devolve SEMPRE um caminho: o Auth.js redireciona e não
 * cria sessão. Qualquer erro, ou chamada fora do contexto, recusa.
 */
export async function socialSignInCallback(params: {
  account?: { provider?: string; type?: string; id_token?: unknown } | null;
}): Promise<true | string> {
  const account = params.account;
  if (account?.type === "credentials") return true;
  try {
    const context = socialAuthContext.getStore();
    if (!context) {
      void logWarn({
        scope: "auth-social",
        action: "callback",
        message: "Login social recusado.",
        metadata: { reason: "no_request_context" },
      });
      return SOCIAL_REDIRECT.unavailable;
    }
    const identity = await socialIdentityFromAccount(account);
    const result = await handleSocialCallback({
      identity,
      cookieHeader: context.request.headers.get("cookie"),
      loginIp: trustedClientIp(context.request),
      origin: origin(context.request),
    });
    context.setCookies.push(...result.setCookies);
    return result.redirect;
  } catch (error) {
    void logWarn({
      scope: "auth-social",
      action: "callback",
      message: "Login social recusado.",
      metadata: { reason: "error" },
      error,
    });
    // Bug-047: a caminho da ponte do LegisPro, o aviso mantém o destino dela.
    const cookie = socialAuthContext.getStore()?.request.headers.get("cookie");
    return socialNoticeRedirect(
      SOCIAL_REDIRECT.unavailable,
      readCookieHeader(cookie, socialCookieName(SOCIAL_NEXT_COOKIE_BASE)),
    );
  }
}

/**
 * `Credentials` `social-ticket`: a sessão do login social nasce só aqui, pelo
 * ticket de uso único deste navegador. Mesmo formato de usuário do login com
 * senha.
 */
export function socialTicketProvider() {
  return Credentials({
    id: "social-ticket",
    name: "Login social",
    credentials: {},
    authorize: async (credentials, request) => {
      const context = socialAuthContext.getStore();
      const req = (request as Request | undefined) ?? context?.request;
      if (!req) return null;
      const raw = (credentials ?? {}) as Record<string, unknown>;
      const code = typeof raw.token === "string" ? raw.token : undefined;
      const stayConnected =
        raw.stayConnected === "false" ? ("false" as const) : ("true" as const);
      const cookieHeader = req.headers.get("cookie");
      const result = await authorizeSocialTicket({
        cookieHeader,
        code,
        stayConnected,
        loginIp: trustedClientIp(req),
        origin: origin(req),
        trustToken: readCookieHeader(cookieHeader, TRUST_COOKIE),
      });
      context?.setCookies.push(...result.setCookies);
      return result.user;
    },
  });
}

/** Defesa extra no `jwt`: conta OAuth/OIDC nunca vira sessão direto. */
export function isProviderAccount(
  account: { type?: string } | null | undefined,
): boolean {
  return account?.type === "oauth" || account?.type === "oidc";
}
