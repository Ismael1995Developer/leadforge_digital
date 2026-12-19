import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { acceptSecondFactor } from "@backend/lib/2fa/service";
import { rateLimit } from "@backend/lib/rate-limit";
import { notifyTwoFactorDisabled } from "@backend/lib/auth/account-notices";
import { recordActivity } from "@backend/lib/auditoria/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  password: z.string().min(1),
  code: z.string().trim().min(1),
});

const RECUSA = "Não foi possível desativar a verificação.";

/**
 * POST /api/painel/conta/2fa/disable
 * Desativa o 2FA da própria conta. Exige a senha e um código TOTP ou de
 * backup. Master que desliga o fator perde as rotas de master até reativar.
 */
export async function POST(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    if (!rateLimit(`2fa-disable:${me.id}`, 8, 15 * 60 * 1000).ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Tente novamente mais tarde." },
        { status: 429 },
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: RECUSA }, { status: 400 });
    }

    const user = await prisma.user.findUnique({ where: { id: me.id } });
    if (!user) throw new NotFoundError("Usuário não encontrado");
    if (!user.twoFactorEnabled) {
      return NextResponse.json({ error: RECUSA }, { status: 400 });
    }

    // Feature-076.5: conta só social não tem senha para confirmar; desligar o
    // 2FA dela fica para a reautenticação pelo provedor (076.6). Recusa igual.
    const passwordOk =
      user.hasPassword && user.password
        ? await bcrypt.compare(parsed.data.password, user.password)
        : false;
    const factor = passwordOk
      ? await acceptSecondFactor(user, parsed.data.code)
      : { ok: false as const };
    if (!passwordOk || !factor.ok) {
      return NextResponse.json({ error: RECUSA }, { status: 400 });
    }

    await prisma.user.update({
      where: { id: me.id },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorBackupCodes: [],
      },
    });

    if (me.tenantId) {
      await recordActivity({
        tenantId: me.tenantId,
        userId: me.id,
        type: "TWO_FACTOR_DISABLED",
        module: "acesso",
        entity: "User",
        entityId: me.id,
      });
    }
    await notifyTwoFactorDisabled(user.email);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
