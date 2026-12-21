import { NextRequest } from "next/server";
import { prisma } from "@backend/lib/prisma";
import { assertRegistrationDataComplete } from "@backend/lib/saas-signup/registration-data-repository";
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
    // Feature-077: teste pelo Google só paga com os dados cadastrais.
    await assertRegistrationDataComplete(prisma, me.id);
    const body = await req.json().catch(() => null);
    return ok(await startCheckout(me.id, body, { now: new Date() }));
  } catch (error) {
    return billingResponse(error);
  }
}
