/**
 * Guard de acesso às contas de WhatsApp. Cada conta é um espaço
 * (marketing/solar/myfamily) — mas o WhatsApp tem uma permissão PRÓPRIA
 * (`whatsappSpaces`), à parte do acesso geral ao espaço (`spaces`): um
 * colaborador só enxerga/aciona o WhatsApp de um espaço se tiver acesso ao
 * espaço E o admin tiver liberado o WhatsApp dele especificamente. Admin vê
 * (e libera) todas as contas.
 */

import { NextResponse } from "next/server";
import { requireAuth, type AuthUser } from "@backend/lib/auth-guard";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { isSpaceId, SPACE_IDS, type SpaceId } from "@backend/lib/spaces/config";
import { GatewayError } from "./gateway";

export interface AccountContext {
  user: AuthUser;
  account: SpaceId;
}

/** Contas de WhatsApp que o usuário pode ver: admin vê todas; colaborador só
 *  o subconjunto de `spaces` também presente em `whatsappSpaces`. */
export function getAllowedWhatsAppSpaceIds(user: AuthUser): SpaceId[] {
  if (user.role === "admin" || !user.role) return [...SPACE_IDS];
  const spaces = (user.spaces ?? []).filter(isSpaceId) as SpaceId[];
  const whatsappSpaces = (user.whatsappSpaces ?? []).filter(
    isSpaceId,
  ) as SpaceId[];
  return spaces.filter((s) => whatsappSpaces.includes(s));
}

/** Exige sessão + acesso ao WhatsApp da conta. Com `admin`, exige também o
 *  papel de administrador (ex.: conectar/desconectar um número). Lança 401/403. */
export async function assertAccountAccess(
  account: string,
  opts?: { admin?: boolean },
): Promise<AccountContext> {
  const user = await requireAuth();
  if (!isSpaceId(account))
    throw new ForbiddenError("Conta de WhatsApp inválida.");
  if (opts?.admin && user.role !== "admin") {
    throw new ForbiddenError("Ação restrita a administradores.");
  }
  const allowed = getAllowedWhatsAppSpaceIds(user);
  if (!allowed.includes(account)) {
    throw new ForbiddenError("Sem acesso a esta conta de WhatsApp.");
  }
  return { user, account };
}

/**
 * Envolve o handler: valida o acesso, executa e serializa o resultado em JSON.
 * Mapeia `GatewayError` para o status original e delega o resto ao handler
 * padrão de erros do painel.
 */
export async function guardAndRun<T>(
  account: string,
  run: (ctx: AccountContext) => Promise<T>,
  opts?: { admin?: boolean },
): Promise<NextResponse> {
  try {
    const ctx = await assertAccountAccess(account, opts);
    return NextResponse.json(await run(ctx));
  } catch (error) {
    if (error instanceof GatewayError) {
      // Repassa código/estado quando o gateway os envia — o painel precisa
      // distinguir "405 antes do QR" de uma falha genérica para orientar o
      // atendente (e para não ficar girando o spinner de "Conectando…").
      return NextResponse.json(
        {
          error: error.message,
          ...(error.code ? { errorCode: error.code } : {}),
          ...(error.retryable === undefined
            ? {}
            : { retryable: error.retryable }),
          ...(error.state ? { state: error.state } : {}),
        },
        { status: error.status },
      );
    }
    return handleApiError(error);
  }
}
