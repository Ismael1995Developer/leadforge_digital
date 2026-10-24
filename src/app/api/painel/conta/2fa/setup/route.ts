import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError, ConflictError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import {
  generateSecret,
  buildOtpauthUrl,
  encryptTotpSecret,
} from "@backend/lib/2fa/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/painel/conta/2fa/setup
 * Gera um segredo TOTP provisório (cifrado) e devolve o QR + segredo para o
 * usuário cadastrar no app autenticador. Só confirma de verdade no /enable.
 */
export async function POST() {
  try {
    const me = await requireSessionAuth();
    const user = await prisma.user.findUnique({ where: { id: me.id } });
    if (!user) throw new NotFoundError("Usuário não encontrado");
    if (user.twoFactorEnabled)
      throw new ConflictError("A verificação em duas etapas já está ativa.");

    const secret = generateSecret();
    await prisma.user.update({
      where: { id: me.id },
      data: { twoFactorSecret: encryptTotpSecret(secret) },
    });

    const otpauth = buildOtpauthUrl(user.email, secret);
    const qr = await QRCode.toDataURL(otpauth);
    return NextResponse.json({ qr, otpauth, secret });
  } catch (error) {
    return handleApiError(error);
  }
}
