import { NextRequest, NextResponse } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  SUPPORT_COOKIE,
  endFlowSupport,
} from "@backend/lib/saas-master-access/session";
import { guardMutation } from "../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Sai do modo suporte (Feature-030): encerra a sessão no banco e apaga o
 * cookie. É a única escrita que o middleware deixa passar com o cookie ativo.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    await endFlowSupport(me.id, req.cookies.get(SUPPORT_COOKIE)?.value);
    const res = NextResponse.json({ redirectUrl: "/dashboard" });
    res.cookies.delete(SUPPORT_COOKIE);
    return res;
  } catch (error) {
    return handleApiError(error);
  }
}
