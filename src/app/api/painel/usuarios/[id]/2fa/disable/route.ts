import { NextRequest, NextResponse } from "next/server";
import { handleApiError, NotFoundError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/usuarios/[id]/2fa/disable
 * Admin desativa o 2FA de outro usuário (ex.: colaborador perdeu o acesso ao
 * autenticador). Diferente de /api/painel/conta/2fa/disable (autosserviço,
 * exige a própria senha) — aqui a autorização é o papel de admin, sem senha.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const { id } = await params;

    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundError("Usuário não encontrado");

    await prisma.user.update({
      where: { id },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorBackupCodes: [],
      },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
