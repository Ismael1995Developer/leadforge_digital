import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { getStatus, subscribe } from "@backend/lib/saas-billing/self-service";
import { billingResponse, guardMutation, ok } from "./respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Status das assinaturas da organização do titular. Modo simulado apenas. */
export async function GET() {
  try {
    const me = await requireSessionAuth();
    return ok(await getStatus(me.id, { now: new Date() }));
  } catch (error) {
    return billingResponse(error);
  }
}

/**
 * Contrata (assinatura pendente + primeira cobrança, sem direito pago).
 * Exige `Idempotency-Key`, cotação com hash e aceite dos termos. Nunca recebe
 * organização, valor ou moeda.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    const result = await subscribe(
      me.id,
      { body, idempotencyKey: req.headers.get("idempotency-key") },
      { now: new Date() },
    );
    return ok(result, result.created ? 201 : 200);
  } catch (error) {
    return billingResponse(error);
  }
}
