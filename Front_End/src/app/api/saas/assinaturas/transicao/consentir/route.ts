import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { acceptTransitionConsent } from "@backend/lib/saas-billing/version-consent";
import { billingResponse, guardMutation, ok } from "../../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * O titular aceita o preço maior de uma transição de versão proposta (D29).
 * Sessão, e-mail verificado, 2FA e CSRF. O hash do plano que ele viu é
 * conferido contra o plano refeito agora; a transição precisa ser da
 * organização dele. Aceitar só agenda: nada troca de versão. Modo simulado.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    return ok(await acceptTransitionConsent(me.id, body, { now: new Date() }));
  } catch (error) {
    return billingResponse(error);
  }
}
