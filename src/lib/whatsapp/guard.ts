/**
 * Guard de acesso às contas de WhatsApp. Reaproveita a permissão de espaços do
 * painel: cada conta é um espaço (marketing/solar/myfamily), então um colaborador
 * só enxerga/aciona a conta do(s) espaço(s) a que tem acesso. Admin vê todas.
 */

import { NextResponse } from "next/server";
import { requireAuth, type AuthUser } from "@/lib/auth-guard";
import { ForbiddenError, handleApiError } from "@/lib/api";
import { getAllowedSpaceIds } from "@/lib/spaces/server";
import { isSpaceId, type SpaceId } from "@/lib/spaces/config";
import { GatewayError } from "./gateway";

export interface AccountContext {
  user: AuthUser;
  account: SpaceId;
}

/** Exige sessão + acesso ao espaço da conta. Com `admin`, exige também o papel
 *  de administrador (ex.: conectar/desconectar um número). Lança 401/403. */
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
  const allowed = await getAllowedSpaceIds();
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
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    return handleApiError(error);
  }
}
