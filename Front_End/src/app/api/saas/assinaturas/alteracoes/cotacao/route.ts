import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { getChangeQuote } from "@backend/lib/saas-billing/change-service";
import { billingResponse, ok } from "../../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Cotação do servidor para uma mudança de plano ou novo complemento. Só leitura. */
export async function GET(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const params = req.nextUrl.searchParams;
    const result = await getChangeQuote(
      me.id,
      {
        subscriptionId: params.get("subscriptionId"),
        action: params.get("action"),
        target: params.get("target"),
      },
      { now: new Date() },
    );
    return ok(result);
  } catch (error) {
    return billingResponse(error);
  }
}
