import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { startCheckout } from "@backend/lib/saas-billing/self-service";
import { billingResponse, guardMutation, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Inicia a autorização da cobrança no Mercado Pago para a assinatura pendente
 * do titular (Feature-022.8). Devolve só o link (domínio do Mercado Pago, em
 * https). Não ativa nada: o direito só nasce quando o servidor relê o
 * pagamento.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    return ok(await startCheckout(me.id, body, { now: new Date() }));
  } catch (error) {
    return billingResponse(error);
  }
}
