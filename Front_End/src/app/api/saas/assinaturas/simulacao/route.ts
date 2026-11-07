import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { simulatePayment } from "@backend/lib/saas-billing/self-service";
import { billingResponse, guardMutation, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Simula a resposta do provedor FALSO para a cobrança aberta do titular.
 * Só existe com `SAAS_BILLING_MODE=simulated` e nunca em produção (fora disso
 * responde 404). Não é webhook: não recebe evento de terceiro e passa pelo
 * mesmo caminho de conciliação do pagamento.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    return ok(await simulatePayment(me.id, body, { now: new Date() }));
  } catch (error) {
    return billingResponse(error);
  }
}
