import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { revokeCancellationAsHolder } from "@backend/lib/saas-billing/cancellation";
import { billingResponse, guardMutation, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * O titular desiste do cancelamento enquanto o período pago ainda não acabou
 * (Feature-048.4). A organização vem da sessão.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const body = await req.json().catch(() => null);
    return ok(
      await revokeCancellationAsHolder(me.id, body, { now: new Date() }),
    );
  } catch (error) {
    return billingResponse(error);
  }
}
