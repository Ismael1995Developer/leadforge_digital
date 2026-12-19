import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import {
  notifyPasswordChanged,
  notifyPasswordSet,
} from "@backend/lib/auth/account-notices";
import { auditAccountChange } from "@backend/lib/auth/social/account";
import { loadSocialAccount } from "@backend/lib/auth/social/flow";
import {
  MIN_PASSWORD_LENGTH,
  MIN_PASSWORD_MESSAGE,
} from "@backend/lib/auth/password-policy";
import { acceptSecondFactor } from "@backend/lib/2fa/service";
import { consumeResetToken, peekResetToken } from "@backend/lib/auth/reset";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  token: z.string().min(10),
  password: z.string().min(MIN_PASSWORD_LENGTH, MIN_PASSWORD_MESSAGE),
  /** Código do autenticador ou de backup: obrigatório se a conta tem 2FA. */
  code: z.string().max(32).optional(),
});

const LINK_INVALID = "Link inválido ou expirado. Solicite um novo.";
const CODE_NEEDED =
  "Esta conta usa verificação em duas etapas. Informe o código do app autenticador ou um código de backup.";
const CODE_WRONG = "Código inválido. Confira e tente de novo.";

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

    // Feature-076.6: o e-mail sozinho não passa por cima do 2FA. Com 2FA
    // ligado, o código é conferido ANTES de gastar o link (código errado não
    // queima o link) e antes de gravar a senha — inclusive a PRIMEIRA senha
    // de uma conta que só entrava pelo provedor.
    const peekedId = await peekResetToken(parsed.data.token);
    if (!peekedId) {
      return NextResponse.json({ error: LINK_INVALID }, { status: 400 });
    }
    const before = await prisma.user.findUnique({
      where: { id: peekedId },
      select: {
        hasPassword: true,
        twoFactorEnabled: true,
        twoFactorSecret: true,
        twoFactorBackupCodes: true,
      },
    });
    if (!before) {
      return NextResponse.json({ error: LINK_INVALID }, { status: 400 });
    }
    let backupCodes: string[] | null = null;
    if (before.twoFactorEnabled) {
      const code = (parsed.data.code ?? "").replace(/\s+/g, "");
      if (!code) {
        return NextResponse.json(
          { error: CODE_NEEDED, needsCode: true },
          { status: 400 },
        );
      }
      if (
        !(
          await consumeSharedRateLimit(
            `reset-2fa:${peekedId}`,
            5,
            15 * 60 * 1000,
          )
        ).ok
      ) {
        return NextResponse.json(
          { error: "Muitas tentativas. Tente novamente mais tarde." },
          { status: 429 },
        );
      }
      const accepted = await acceptSecondFactor(before, code);
      if (!accepted.ok) {
        return NextResponse.json(
          { error: CODE_WRONG, needsCode: true },
          { status: 400 },
        );
      }
      if (accepted.backupCodes.length !== before.twoFactorBackupCodes.length) {
        backupCodes = accepted.backupCodes;
      }
    }

    const userId = await consumeResetToken(parsed.data.token);
    if (!userId || userId !== peekedId) {
      return NextResponse.json({ error: LINK_INVALID }, { status: 400 });
    }

    const hash = await bcrypt.hash(parsed.data.password, 12);
    // Feature-076.6: a conta que só entrava pelo provedor ganha aqui a
    // PRIMEIRA senha (o link no e-mail provou a posse da caixa; o 2FA, se
    // ligado, foi conferido acima). `hasPassword` liga junto com o hash.
    const updated = await prisma.user.update({
      where: { id: userId },
      // Redefinir a senha derruba toda sessão aberta antes: quem invadiu a
      // conta não continua dentro com o cookie que já tinha.
      data: {
        password: hash,
        hasPassword: true,
        sessionsValidFrom: new Date(),
        // Código de backup gasto sai da lista na mesma escrita.
        ...(backupCodes ? { twoFactorBackupCodes: backupCodes } : {}),
      },
      select: { email: true, name: true },
    });
    const firstPassword = before.hasPassword === false;

    // Invalida quaisquer outros tokens pendentes desse usuário.
    await prisma.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    });

    const account = await loadSocialAccount(prisma, userId);
    await auditAccountChange({
      userId,
      actorName: updated.name,
      sessionTenantId: account?.sessionTenantId ?? null,
      type: firstPassword ? "PASSWORD_SET" : "PASSWORD_CHANGED",
      entity: "User",
      entityId: userId,
    });
    if (firstPassword) await notifyPasswordSet(updated.email);
    else await notifyPasswordChanged(updated.email);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "Não foi possível redefinir a senha." },
      { status: 500 },
    );
  }
}
