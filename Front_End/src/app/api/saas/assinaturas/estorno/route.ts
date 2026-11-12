import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { requestRefundAsHolder } from "@backend/lib/saas-billing/self-service";
import { billingResponse, guardMutation, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * O titular pede o estorno de uma cobrança da própria organização
 * (Feature-022.7). É só o pedido: o Master decide e executa. A organização vem
 * da sessão; `chargeId` de outra organização responde como inexistente.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    return ok(await requestRefundAsHolder(me.id, body, { now: new Date() }));
  } catch (error) {
    return billingResponse(error);
  }
}
