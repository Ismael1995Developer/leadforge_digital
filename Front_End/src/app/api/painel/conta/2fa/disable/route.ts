import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import {
  auditAccountChange,
  verifyAccountProof,
} from "@backend/lib/auth/social/account";
import {
  SOCIAL_TICKET_COOKIE_BASE,
  serializeSocialCookie,
  socialCookieName,
} from "@backend/lib/auth/social/cookies";
import { refuseCrossSiteAccountRequest } from "@/app/api/painel/conta/account-http";
import { rateLimit } from "@backend/lib/rate-limit";
import { notifyTwoFactorDisabled } from "@backend/lib/auth/account-notices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z
  .object({
    /** Ausente na conta só social: a prova é o ticket `reauth` (076.6). */
    password: z.string().max(200).optional(),
    code: z.string().trim().min(1).max(40),
  })
  .strict();

const RECUSA = "Não foi possível desativar a verificação.";

/**
 * POST /api/painel/conta/2fa/disable
 * Desativa o 2FA da própria conta. Exige reautenticação recente — a senha, ou
 * (Feature-076.6, conta só social) o ticket `reauth` deste navegador, gravado
 * por um novo login no provedor já vinculado — E um código TOTP ou de backup.
 * Master que desliga o fator perde as rotas de master até reativar.
 */
export async function POST(req: NextRequest) {
  try {
    const refused = refuseCrossSiteAccountRequest(req);
    if (refused) return refused;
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

    // Feature-076.6: a mesma prova das outras ações sensíveis da conta (senha
    // OU novo login no provedor, e o código). Recusa sempre igual.
    const proof = await verifyAccountProof({
      userId: me.id,
      password: parsed.data.password,
      code: parsed.data.code,
      cookieHeader: req.headers.get("cookie"),
    });
    if (!proof.ok) {
      return NextResponse.json(
        { error: proof.status === 429 ? proof.error : RECUSA },
        { status: proof.status },
      );
    }

    await prisma.user.update({
      where: { id: me.id },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorBackupCodes: [],
      },
    });

    // Feature-076.6: conta de cadastro SaaS (sem tenant na sessão) também
    // ganha trilha, no tenant padrão (mesma regra do login social).
    await auditAccountChange({
      userId: me.id,
      actorName: user.name,
      sessionTenantId: me.tenantId ?? null,
      type: "TWO_FACTOR_DISABLED",
      entity: "User",
      entityId: me.id,
    });
    await notifyTwoFactorDisabled(user.email);

    const res = NextResponse.json({ ok: true });
    if (proof.via === "provider") {
      res.headers.append(
        "set-cookie",
        serializeSocialCookie(
          socialCookieName(SOCIAL_TICKET_COOKIE_BASE),
          "",
          0,
        ),
      );
    }
    return res;
  } catch (error) {
    return handleApiError(error);
  }
}
