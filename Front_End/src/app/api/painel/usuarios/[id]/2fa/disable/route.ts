import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { resetUserTwoFactor } from "@backend/lib/usuarios/repository";
import { requireOwnerScope } from "@backend/lib/usuarios/tenant-scope";
import { notifyTwoFactorDisabled } from "@backend/lib/auth/account-notices";
import { recordActivity } from "@backend/lib/auditoria/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/usuarios/[id]/2fa/disable
 * Admin desativa o 2FA de outra conta do mesmo tenant que perdeu o
 * autenticador. Não alcança Master: essa recuperação não tem rota.
 * A própria conta usa /api/painel/conta/2fa/disable, com senha e código.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const scope = await requireOwnerScope();
    const { id } = await params;
    if (id === scope.actorId) {
      return NextResponse.json(
        { error: "Use a verificação da própria conta." },
        { status: 403 },
      );
    }
    const target = await resetUserTwoFactor(id, scope);
    await recordActivity({
      tenantId: scope.tenantId,
      userId: scope.actorId,
      type: "TWO_FACTOR_DISABLED",
      module: "acesso",
      entity: "User",
      entityId: id,
    });
    await notifyTwoFactorDisabled(target.email);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
