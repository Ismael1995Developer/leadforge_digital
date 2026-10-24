import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import {
  verifyTotp,
  decryptTotpSecret,
  generateBackupCodes,
  hashBackupCodes,
} from "@backend/lib/2fa/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ token: z.string().trim().min(6) });

/**
 * POST /api/painel/conta/2fa/enable
 * Confirma o código do app autenticador, ativa o 2FA e devolve os códigos
 * de backup (exibidos uma única vez).
 */
export async function POST(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Informe o código." }, { status: 400 });
    }

    const user = await prisma.user.findUnique({ where: { id: me.id } });
    if (!user) throw new NotFoundError("Usuário não encontrado");
    if (!user.twoFactorSecret) {
      return NextResponse.json(
        { error: "Inicie a configuração antes de confirmar." },
        { status: 400 },
      );
    }

    const secret = decryptTotpSecret(user.twoFactorSecret);
    if (!secret || !verifyTotp(secret, parsed.data.token)) {
      return NextResponse.json(
        { error: "Código inválido. Tente novamente." },
        { status: 400 },
      );
    }

    const backupCodes = generateBackupCodes();
    const hashed = await hashBackupCodes(backupCodes);
    await prisma.user.update({
      where: { id: me.id },
      data: { twoFactorEnabled: true, twoFactorBackupCodes: hashed },
    });

    return NextResponse.json({ backupCodes });
  } catch (error) {
    return handleApiError(error);
  }
}
