import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  FLOW_SUPPORT_TTL_MS,
  SUPPORT_COOKIE,
  SupportError,
  startFlowSupport,
  startLegisproSupport,
} from "@backend/lib/saas-master-access/session";
import { guardMutation } from "../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    organizationId: z.string().regex(/^[a-zA-Z0-9_-]{8,40}$/),
    product: z.enum(["flow", "legispro"]),
    reason: z.string().max(300),
  })
  .strict();

/**
 * Master entra como SUPORTE numa organização escolhida (Feature-030), em
 * modo somente leitura. Flow: grava a sessão e o cookie assinado `lf_support`
 * (60 min). Legispro: grava a entrada e devolve a URL com token de uso único.
 * Só Master com 2FA (`requireMasterAdmin`); CSRF de origem.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireMasterAdmin();
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Revise os dados e tente de novo." },
        { status: 400 },
      );
    }
    const { organizationId, product, reason } = parsed.data;
    if (product === "legispro") {
      const { redirectUrl } = await startLegisproSupport({
        masterUserId: me.id,
        organizationId,
        reason,
      });
      return NextResponse.json({ redirectUrl });
    }
    const session = await startFlowSupport({
      masterUserId: me.id,
      organizationId,
      reason,
    });
    const res = NextResponse.json({ redirectUrl: "/flow" });
    res.cookies.set(SUPPORT_COOKIE, session.cookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: Math.floor(FLOW_SUPPORT_TTL_MS / 1000),
    });
    return res;
  } catch (error) {
    if (error instanceof SupportError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    return handleApiError(error);
  }
}
