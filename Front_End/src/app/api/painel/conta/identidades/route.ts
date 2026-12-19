import { NextRequest, NextResponse } from "next/server";

import { handleApiError } from "@backend/lib/api";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { loadAccessMethods } from "@backend/lib/auth/social/account";
import { ACCOUNT_NO_STORE } from "@/app/api/painel/conta/account-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/conta/identidades — Feature-076.6. Métodos de acesso da
 * PRÓPRIA conta (senha e provedores vinculados), sempre pelo usuário da
 * sessão. Sem `subject`, emissor ou token: só provedor, e-mail mostrado no
 * vínculo e datas.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const view = await loadAccessMethods({
      userId: me.id,
      cookieHeader: req.headers.get("cookie"),
    });
    if (!view) {
      return NextResponse.json(
        { error: "Conta não encontrada." },
        { status: 404, headers: ACCOUNT_NO_STORE },
      );
    }
    return NextResponse.json(view, { headers: ACCOUNT_NO_STORE });
  } catch (error) {
    return handleApiError(error);
  }
}
