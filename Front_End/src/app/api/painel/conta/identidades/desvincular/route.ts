import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { handleApiError } from "@backend/lib/api";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { notifyIdentityUnlinked } from "@backend/lib/auth/account-notices";
import {
  auditAccountChange,
  providerLabel,
  unlinkSocialIdentity,
  verifyAccountProof,
} from "@backend/lib/auth/social/account";
import {
  ACCOUNT_NO_STORE,
  refuseCrossSiteAccountRequest,
} from "@/app/api/painel/conta/account-http";
import {
  SOCIAL_TICKET_COOKIE_BASE,
  serializeSocialCookie,
  socialCookieName,
} from "@backend/lib/auth/social/cookies";

/**
 * POST /api/painel/conta/identidades/desvincular — Feature-076.6.
 *
 * Remove um provedor da PRÓPRIA conta (id da identidade, sempre filtrado pelo
 * usuário da sessão). Exige reautenticação recente (senha, ou o ticket
 * `reauth` deste navegador) e o código do 2FA quando ligado. Nunca deixa a
 * conta sem jeito de entrar: com a trava no usuário, duas remoções ao mesmo
 * tempo não passam da regra do último método. Avisa o titular e grava a
 * trilha. O registro do teste da identidade fica (finalidade antifraude).
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    identityId: z.string().min(1).max(64),
    password: z.string().max(200).optional(),
    code: z.string().max(40).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const refused = refuseCrossSiteAccountRequest(req);
    if (refused) return refused;
    const me = await requireSessionAuth();
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Pedido inválido." },
        { status: 400, headers: ACCOUNT_NO_STORE },
      );
    }

    const proof = await verifyAccountProof({
      userId: me.id,
      password: parsed.data.password,
      code: parsed.data.code,
      cookieHeader: req.headers.get("cookie"),
    });
    if (!proof.ok) {
      return NextResponse.json(
        { error: proof.error },
        { status: proof.status, headers: ACCOUNT_NO_STORE },
      );
    }

    // Código de backup gasto na prova vale uma vez, mesmo se a remoção for
    // recusada depois.
    if (proof.backupCodes) {
      await prisma.user.update({
        where: { id: me.id },
        data: { twoFactorBackupCodes: proof.backupCodes },
      });
    }

    const result = await unlinkSocialIdentity({
      userId: me.id,
      identityId: parsed.data.identityId,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: ACCOUNT_NO_STORE },
      );
    }

    await auditAccountChange({
      userId: me.id,
      actorName: result.actorName,
      sessionTenantId: me.tenantId ?? null,
      type: "IDENTITY_UNLINKED",
      entity: "UserIdentity",
      entityId: parsed.data.identityId,
    });
    await notifyIdentityUnlinked(result.email, providerLabel(result.provider));

    const res = NextResponse.json({ ok: true }, { headers: ACCOUNT_NO_STORE });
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
