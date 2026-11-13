import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { createAiTopUpOrder } from "@backend/lib/saas-ai/top-up";
import { billingResponse, guardMutation, ok } from "../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Abre (ou devolve) o pedido de recarga do saldo de IA (Feature-027.3). Exige
 * `Idempotency-Key`, CSRF e 2FA; valor mínimo R$ 10 conferido no servidor. O
 * pagamento é o checkout avulso do pedido (Pix ou cartão).
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    const result = await createAiTopUpOrder(
      me.id,
      { body, idempotencyKey: req.headers.get("idempotency-key") },
      { now: new Date() },
    );
    return ok(result, result.created ? 201 : 200);
  } catch (error) {
    return billingResponse(error);
  }
}
