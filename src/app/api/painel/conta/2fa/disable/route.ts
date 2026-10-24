import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ password: z.string().min(1) });

/**
 * POST /api/painel/conta/2fa/disable
 * Desativa o 2FA — exige a senha atual como confirmação.
 */
export async function POST(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Informe sua senha." },
        { status: 400 },
      );
    }

    const user = await prisma.user.findUnique({ where: { id: me.id } });
    if (!user) throw new NotFoundError("Usuário não encontrado");

    const valid = await bcrypt.compare(parsed.data.password, user.password);
    if (!valid) {
      return NextResponse.json({ error: "Senha incorreta." }, { status: 400 });
    }

    await prisma.user.update({
      where: { id: me.id },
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
