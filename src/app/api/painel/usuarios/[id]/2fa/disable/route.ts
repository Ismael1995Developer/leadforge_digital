import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { resetUserTwoFactor } from "@backend/lib/usuarios/repository";
import { requireOwnerScope } from "@backend/lib/usuarios/tenant-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/usuarios/[id]/2fa/disable
 * Admin desativa o 2FA de outro usuário (ex.: colaborador perdeu o acesso ao
 * autenticador). Diferente de /api/painel/conta/2fa/disable (autosserviço,
 * exige a própria senha) — aqui a autorização é o papel de admin, sem senha.
 * Por isso o alvo tem que ser do tenant do ator (ver `resetUserTwoFactor`).
 */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const scope = await requireOwnerScope();
    const { id } = await params;
    await resetUserTwoFactor(id, scope);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
