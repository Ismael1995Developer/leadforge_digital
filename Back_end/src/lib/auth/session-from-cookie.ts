/**
 * Sessão do painel a partir do cookie do Auth.js — para o backend NestJS.
 *
 * O login continua no Next (NextAuth). Este módulo só LÊ o mesmo cookie e
 * aplica exatamente as regras do `jwt` callback do Next, reaproveitando as
 * mesmas funções (nada reescrito):
 *
 * 1. `getToken` do próprio `next-auth` decifra o cookie (mesmo AUTH_SECRET,
 *    mesmo nome — `__Secure-` em HTTPS —, cookie dividido em pedaços);
 * 2. sessão curta vencida -> sem sessão (`shortSessionExpired`, igual ao
 *    `auth.config`);
 * 3. passado o cache de 60 s (`shouldRecheck`), `revalidateSessionToken`
 *    relê o usuário: revogado por `sessionsValidFrom`, desativado ou
 *    inexistente -> sem sessão; papel, espaços e tenant vêm do banco.
 *
 * Diferença deliberada e mais estrita: o Next regrava o cookie com o novo
 * `checkedAt`; aqui o cookie não é regravado (o login é do Next), então depois
 * dos 60 s cada requisição reconfere no banco.
 */

import { getToken } from "next-auth/jwt";
import {
  shortSessionExpired,
  shouldRecheck,
} from "@backend/lib/monitoramento/revocation";
import { revalidateSessionToken } from "./session-claims";
import { sessionUserFromToken } from "./session-user";
import type { RequestSessionUser } from "./request-context";

/** Mesmo intervalo do `REVOCATION_CACHE_MS` de `Front_End/src/auth.ts`. */
export const REVOCATION_RECHECK_MS = 60_000;

const SECURE_COOKIE = "__Secure-authjs.session-token";

export async function sessionFromCookieHeader(
  cookieHeader: string | null | undefined,
  opts: { secret?: string; nowMs?: number } = {},
): Promise<{ user: RequestSessionUser } | null> {
  const secret = opts.secret ?? process.env.AUTH_SECRET;
  // Sem segredo não há como validar nada: falha fechada, nunca "aceita".
  if (!secret || !cookieHeader) return null;

  const secureCookie = cookieHeader.includes(SECURE_COOKIE);
  const token = await getToken({
    req: { headers: new Headers({ cookie: cookieHeader }) },
    secret,
    secureCookie,
  }).catch(() => null);
  if (!token) return null;

  const now = opts.nowMs ?? Date.now();
  if (shortSessionExpired(token.sessionExpiresAt as number | undefined, now)) {
    return null;
  }

  let claims: Record<string, unknown> = token;
  if (
    typeof token.id === "string" &&
    shouldRecheck(
      token.checkedAt as number | undefined,
      now,
      REVOCATION_RECHECK_MS,
    )
  ) {
    const revalidado = await revalidateSessionToken({ ...token }, now);
    if (!revalidado) return null;
    claims = revalidado;
  }

  return { user: sessionUserFromToken(claims) };
}
