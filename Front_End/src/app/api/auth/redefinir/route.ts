import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { notifyPasswordChanged } from "@backend/lib/auth/account-notices";
import {
  MIN_PASSWORD_LENGTH,
  MIN_PASSWORD_MESSAGE,
} from "@backend/lib/auth/password-policy";
import { consumeResetToken } from "@backend/lib/auth/reset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  token: z.string().min(10),
  password: z.string().min(MIN_PASSWORD_LENGTH, MIN_PASSWORD_MESSAGE),
});

/** POST /api/auth/redefinir — define a nova senha a partir de um token válido. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
        { status: 400 },
      );
    }

    const userId = await consumeResetToken(parsed.data.token);
    if (!userId) {
      return NextResponse.json(
        { error: "Link inválido ou expirado. Solicite um novo." },
        { status: 400 },
      );
    }

    const hash = await bcrypt.hash(parsed.data.password, 12);
    const updated = await prisma.user.update({
      where: { id: userId },
      // Redefinir a senha derruba toda sessão aberta antes: quem invadiu a
      // conta não continua dentro com o cookie que já tinha.
      data: { password: hash, sessionsValidFrom: new Date() },
      select: { email: true },
    });

    // Invalida quaisquer outros tokens pendentes desse usuário.
    await prisma.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    });

    await notifyPasswordChanged(updated.email);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "Não foi possível redefinir a senha." },
      { status: 500 },
    );
  }
}
