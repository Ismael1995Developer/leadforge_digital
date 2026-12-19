import { NextRequest, NextResponse } from "next/server";

import { handleApiError } from "@backend/lib/api";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { notifyIdentityLinked } from "@backend/lib/auth/account-notices";
import {
  auditAccountChange,
  confirmSocialLink,
  providerLabel,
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
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";

/**
 * POST /api/painel/conta/identidades/confirmar — Feature-076.6.
 *
 * Confirma o vínculo pendente DESTE navegador (ticket `link` gravado pelo
 * callback). A sessão tem de ser do mesmo usuário que pediu o vínculo; o
 * ticket é de uso único e a gravação acontece numa transação com trava no
 * usuário (identidade + registro do teste com a retenção original). Avisa o
 * titular e grava a trilha.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const refused = refuseCrossSiteAccountRequest(req);
    if (refused) return refused;
    const me = await requireSessionAuth();
    if (
      !(
        await consumeSharedRateLimit(
          `social-account-confirm:${me.id}`,
          10,
          15 * 60 * 1000,
        )
      ).ok
    ) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde alguns minutos." },
        { status: 429, headers: ACCOUNT_NO_STORE },
      );
    }

    const result = await confirmSocialLink({
      userId: me.id,
      cookieHeader: req.headers.get("cookie"),
    });
    const clearTicket = serializeSocialCookie(
      socialCookieName(SOCIAL_TICKET_COOKIE_BASE),
      "",
      0,
    );
    if (!result.ok) {
      const res = NextResponse.json(
        { error: result.error },
        { status: result.status, headers: ACCOUNT_NO_STORE },
      );
      if (result.status === 410 || result.status === 409) {
        res.headers.append("set-cookie", clearTicket);
      }
      return res;
    }

    await auditAccountChange({
      userId: me.id,
      actorName: result.actorName,
      sessionTenantId: me.tenantId ?? result.sessionTenantId,
      type: "IDENTITY_LINKED",
      entity: "UserIdentity",
      entityId: result.identityId,
    });
    await notifyIdentityLinked(result.email, providerLabel(result.provider));

    const res = NextResponse.json(
      { ok: true, provider: result.provider },
      { headers: ACCOUNT_NO_STORE },
    );
    res.headers.append("set-cookie", clearTicket);
    return res;
  } catch (error) {
    return handleApiError(error);
  }
}
