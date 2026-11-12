import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { refreshCheckout } from "@backend/lib/saas-billing/self-service";
import { billingResponse, guardMutation, ok } from "../../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Relê o pagamento no Mercado Pago e devolve o estado da assinatura. É o que a
 * página de retorno chama: a URL de volta nunca confirma pagamento sozinha.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    return ok(await refreshCheckout(me.id, body, { now: new Date() }));
  } catch (error) {
    return billingResponse(error);
  }
}
