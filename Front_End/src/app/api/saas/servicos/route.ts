import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import {
  createServiceOrder,
  listServiceOrders,
} from "@backend/lib/saas-billing/service-orders";
import { billingResponse, guardMutation, ok } from "../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Pedidos de serviço (cobrança única) da organização do titular. */
export async function GET() {
  try {
    const me = await requireSessionAuth();
    return ok(await listServiceOrders(me.id));
  } catch (error) {
    return billingResponse(error);
  }
}

/**
 * Abre (ou devolve) o pedido de um serviço de cobrança única (Feature-029.4).
 * Exige `Idempotency-Key`, CSRF e 2FA; o corpo só diz produto e serviço — o
 * valor sai do snapshot da versão da organização.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    const result = await createServiceOrder(
      me.id,
      { body, idempotencyKey: req.headers.get("idempotency-key") },
      { now: new Date() },
    );
    return ok(result, result.created ? 201 : 200);
  } catch (error) {
    return billingResponse(error);
  }
}
