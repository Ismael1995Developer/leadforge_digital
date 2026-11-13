import { NextRequest } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { syncRouterPrices } from "@backend/lib/saas-ai/router";
import { guardMutation, ok } from "../../../../assinaturas/respond";
import { aiResponse } from "../../../../ia/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Atualizar preços": relê o roteador e recalcula o catálogo (027.4). */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireMasterAdmin();
    return ok(await syncRouterPrices(me.id));
  } catch (error) {
    return aiResponse(error);
  }
}
