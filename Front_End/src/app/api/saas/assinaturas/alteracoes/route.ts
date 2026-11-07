import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { requestChange } from "@backend/lib/saas-billing/change-service";
import { billingResponse, guardMutation, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Agenda mudança de plano (upgrade ou downgrade) ou de complemento para o
 * PRÓXIMO período, sem proporcionalidade (D21, D26). Exige `Idempotency-Key`,
 * 2FA e CSRF; as ações que mudam preço levam a cotação com hash e o aceite dos
 * termos. Nunca recebe organização, valor, moeda ou desconto. Modo simulado.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    const result = await requestChange(
      me.id,
      { body, idempotencyKey: req.headers.get("idempotency-key") },
      { now: new Date() },
    );
    return ok(result, result.created ? 201 : 200);
  } catch (error) {
    return billingResponse(error);
  }
}
