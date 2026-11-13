import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { getAiTopUpView } from "@backend/lib/saas-ai/top-up";
import { billingResponse, ok } from "../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Saldo de IA da organização do titular e se a recarga está disponível (027.3). */
export async function GET(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const product =
      req.nextUrl.searchParams.get("productKey") === "erp_juridico"
        ? "erp_juridico"
        : "leadforge_flow";
    return ok(await getAiTopUpView(me.id, product, { now: new Date() }));
  } catch (error) {
    return billingResponse(error);
  }
}
