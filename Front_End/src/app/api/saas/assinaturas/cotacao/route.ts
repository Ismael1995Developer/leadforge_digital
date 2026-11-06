import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { getQuote } from "@backend/lib/saas-billing/self-service";
import { billingResponse, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Cotação do servidor para o pacote e o ciclo pedidos. Só leitura. */
export async function GET(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const params = req.nextUrl.searchParams;
    const result = await getQuote(
      me.id,
      {
        productKey: params.get("productKey"),
        packageCode: params.get("packageCode"),
        billingCycle: params.get("billingCycle"),
      },
      { now: new Date() },
    );
    return ok(result);
  } catch (error) {
    return billingResponse(error);
  }
}
