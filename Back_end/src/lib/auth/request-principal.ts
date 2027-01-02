/**
 * Quem está chamando esta requisição — por SESSÃO (login no painel) ou por
 * CHAVE DE API de agente de IA (`Authorization: Bearer lfk_…`; decisão do
 * proprietário, 2026-10-06).
 *
 * Fonte ÚNICA para `requireAuth`, `getCurrentTenantId` e
 * `getAllowedSpaceIds`/`getActiveSpaceId`: os três concordam sobre quem é,
 * de qual tenant e com quais espaços. Sem isso, uma chamada por chave
 * passaria no `requireAuth` e cairia no tenant/espaço padrão por omissão.
 *
 * Sessão vence: com cookie de login, a chave nem é lida. A chave só vale
 * se, NESTE momento: não foi revogada, não expirou, o usuário é agente de
 * IA ativo, e o vínculo com o tenant da chave e o próprio tenant estão
 * ativos. O papel é SEMPRE colaborador — agente nunca é admin, mesmo que o
 * banco diga outra coisa. Chave inválida, malformada ou ausente é
 * simplesmente "ninguém" (401 no `requireAuth`): a resposta nunca diz se a
 * chave existe. O header nunca é logado.
 */

// Imports ESTÁTICOS de propósito, como `auth-guard`/`spaces/server` sempre
// fizeram: import dinâmico concorrente de `@/auth` quebra no Vitest
// ("Cannot find module next/server"). Quem precisa de carga tardia (sem
// NextAuth em script/sync) importa ESTE módulo dinamicamente —
// `tenant/context.ts`.
import { auth } from "@/auth";
import { activeRequestContext, readRequestHeader } from "./request-context";
import { prisma } from "@backend/lib/prisma";
import { TooManyRequestsError } from "@backend/lib/api-errors";
import { rateLimit } from "@backend/lib/rate-limit";
import { API_KEY_PATTERN, hashApiKey } from "./api-key-format";
import { SPACE_HEADER } from "@backend/lib/spaces/config";

export type PrincipalVia = "session" | "api-key";

export interface RequestPrincipal {
  id: string;
  email?: string | null;
  name?: string | null;
  role?: string | null;
  spaces?: string[];
  whatsappSpaces?: string[];
  tenantId?: string;
  via: PrincipalVia;
  /** Id da linha da chave (só `via: "api-key"`), para a trilha. Nunca a chave
   *  nem o hash. */
  apiKeyId?: string;
}

/** Espaço da chamada por chave (só dentre os espaços do agente). */
export const API_SPACE_HEADER = SPACE_HEADER;

/** Por chave, em memória (por instância — ver `lib/rate-limit.ts`). */
export const API_KEY_RATE_LIMIT = { max: 300, windowMs: 60_000 };

/** `lastUsedAt` é gravado no máximo uma vez por minuto por chave. */
const LAST_USED_THROTTLE_MS = 60_000;

const BEARER = /^Bearer\s+(\S+)$/i;

// Reexportado: `spaces/server` e outros chamadores já importam daqui.
export { readRequestHeader };

/**
 * `countUsage`: só o `requireAuth` conta a requisição (limite por chave e
 * `lastUsedAt`). Tenant e espaço resolvem o mesmo principal sem contar de
 * novo — uma requisição nunca vale por três.
 */
export async function getRequestPrincipal(
  opts: { countUsage?: boolean } = {},
): Promise<RequestPrincipal | null> {
  // Contexto aberto pelo backend NestJS: a sessão vem dele, e o NextAuth nem
  // é consultado (ver `request-context.ts`). Sem contexto, como sempre foi.
  const ctx = activeRequestContext();
  const session = ctx ? await ctx.session() : await auth();
  // Havendo sessão, ela vence — mesmo incompleta (sem `id`): é o que
  // `getCurrentTenantId`/`getAllowedSpaceIds` sempre leram. `requireAuth`
  // continua exigindo `id`, então sessão sem id segue sendo 401.
  if (session?.user) {
    const user = session.user as Partial<Omit<RequestPrincipal, "via">>;
    return { ...user, id: user.id ?? "", via: "session", apiKeyId: undefined };
  }

  return resolveApiKeyPrincipal(await readRequestHeader("authorization"), {
    countUsage: opts.countUsage,
  });
}

export async function resolveApiKeyPrincipal(
  authorization: string | null,
  opts: { countUsage?: boolean; now?: Date } = {},
): Promise<RequestPrincipal | null> {
  const key = BEARER.exec(authorization?.trim() ?? "")?.[1];
  if (!key || !API_KEY_PATTERN.test(key)) return null;
  const now = opts.now ?? new Date();

  const row = await prisma.userApiKey.findUnique({
    where: { keyHash: hashApiKey(key) },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          name: true,
          active: true,
          kind: true,
          spaces: true,
          whatsappSpaces: true,
        },
      },
    },
  });
  if (!row || row.revokedAt) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return null;
  if (!row.user.active || row.user.kind !== "AI") return null;

  const membership = await prisma.tenantMembership.findFirst({
    where: {
      userId: row.userId,
      tenantId: row.tenantId,
      active: true,
      tenant: { active: true },
    },
    select: { id: true },
  });
  if (!membership) return null;

  if (opts.countUsage) {
    const limit = rateLimit(
      `api-key:${row.id}`,
      API_KEY_RATE_LIMIT.max,
      API_KEY_RATE_LIMIT.windowMs,
    );
    if (!limit.ok) {
      throw new TooManyRequestsError(
        `Limite de requisições desta chave atingido. Tente de novo em ${limit.retryAfterSeconds}s.`,
      );
    }
    // Registro de uso não pode derrubar a requisição autenticada.
    await prisma.userApiKey
      .updateMany({
        where: {
          id: row.id,
          OR: [
            { lastUsedAt: null },
            {
              lastUsedAt: {
                lt: new Date(now.getTime() - LAST_USED_THROTTLE_MS),
              },
            },
          ],
        },
        data: { lastUsedAt: now },
      })
      .catch(() => undefined);
  }

  return {
    id: row.user.id,
    email: row.user.email,
    name: row.user.name,
    role: "colaborador",
    spaces: row.user.spaces,
    whatsappSpaces: row.user.whatsappSpaces,
    tenantId: row.tenantId,
    via: "api-key",
    apiKeyId: row.id,
  };
}
