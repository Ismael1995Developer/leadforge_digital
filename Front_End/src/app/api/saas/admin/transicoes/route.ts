import { NextRequest } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { adminTransitions } from "@backend/lib/saas-billing/version-admin";
import { billingResponse, guardMutation, ok } from "../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Transições de versão da oferta (Master com 2FA). `simulate` não escreve
 * (transação somente leitura); `schedule` e `cancel` exigem motivo e
 * `Idempotency-Key`. A versão de destino é sempre o alvo de migração liberado;
 * nunca vem do corpo. Esta rota NÃO troca versão: só agenda.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireMasterAdmin();
    const body = await req.json().catch(() => null);
    const result = await adminTransitions(
      me.id,
      { body, idempotencyKey: req.headers.get("idempotency-key") },
      { now: new Date() },
    );
    return ok(result);
  } catch (error) {
    return billingResponse(error);
  }
}
