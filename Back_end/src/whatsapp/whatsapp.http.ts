/**
 * Helpers HTTP compartilhados pelos controllers do domínio WhatsApp.
 *
 * Adaptação de borda: autenticação, acesso à conta, parsing de query.
 * A regra de negócio fica em `lib/whatsapp/*`.
 */

import { ForbiddenError, UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import type { AuthUser } from "@backend/lib/auth-guard";
import { isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import {
  assertAccountAccess,
  getAllowedWhatsAppSpaceIds,
  type AccountContext,
} from "@backend/lib/whatsapp/guard";
import { GatewayError } from "@backend/lib/whatsapp/gateway";

/** Principal autenticado (o guard global já exigiu `requireAuth`). */
export async function usuarioAutenticado() {
  const user = await getRequestPrincipal();
  if (!user?.id) throw new UnauthorizedError();
  return user;
}

/**
 * Acesso à conta de WhatsApp validado. Retorna o contexto com o `account`
 * (SpaceId) e o `user`. Lança 401/403.
 */
export async function contaAutenticada(
  account: string,
  opts?: { admin?: boolean },
): Promise<AccountContext> {
  return assertAccountAccess(account, opts);
}

/** Arquivo recebido pelo `FileInterceptor` (multer em memória). */
export type ArquivoUpload = {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
};

/**
 * Resolve o espaço do WhatsApp a partir da query string `?space=`, validando
 * contra os espaços permitidos do usuário. Sem `?space=` usa o primeiro
 * espaço permitido (diferente do Next que usa `getActiveSpaceId()` via cookie
 * — no Nest não temos o helper de cookie, então exigimos `?space=` ou usamos
 * o primeiro permitido).
 */
export function resolverEspaco(
  spaceParam: string | undefined,
  user: AuthUser,
): SpaceId {
  const allowed = getAllowedWhatsAppSpaceIds(user);
  if (spaceParam) {
    if (!isSpaceId(spaceParam) || !allowed.includes(spaceParam)) {
      throw new ForbiddenError("Sem acesso a este espaço.");
    }
    return spaceParam;
  }
  if (allowed.length === 0) {
    throw new ForbiddenError("Sem acesso a nenhum espaço de WhatsApp.");
  }
  return allowed[0];
}

/**
 * Mapeia `GatewayError` para um objeto de resposta rico (com `errorCode`,
 * `retryable` e `state` quando presentes), para ser enviado ao cliente com
 * o status original do gateway. Retorna `null` se o erro não for de gateway.
 */
export function respostaGatewayError(error: unknown): {
  status: number;
  body: Record<string, unknown>;
} | null {
  if (!(error instanceof GatewayError)) return null;
  return {
    status: error.status,
    body: {
      error: error.message,
      ...(error.code ? { errorCode: error.code } : {}),
      ...(error.retryable === undefined ? {} : { retryable: error.retryable }),
      ...(error.state ? { state: error.state } : {}),
    },
  };
}
