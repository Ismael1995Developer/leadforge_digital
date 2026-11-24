import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { cancelSubscriptionAsHolder } from "@backend/lib/saas-billing/cancellation";
import { billingResponse, guardMutation, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * O titular cancela a assinatura da PRÓPRIA organização (Feature-048.4): usa até
 * o fim do período já pago e não é cobrado de novo; em atraso, encerra na hora.
 * A organização vem da sessão; a chave de idempotência evita duplo clique.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    return ok(
      await cancelSubscriptionAsHolder(me.id, body, { now: new Date() }),
    );
  } catch (error) {
    return billingResponse(error);
  }
}
