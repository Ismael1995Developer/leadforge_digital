import { NextRequest } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import {
  getAiPricingSettings,
  routerApiKey,
  saveAiPricingSettings,
} from "@backend/lib/saas-ai/router";
import { saasAiEnabled } from "@backend/lib/saas-ai/gateway";
import { guardMutation, ok } from "../../../assinaturas/respond";
import { aiResponse } from "../../../ia/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Câmbio e margem da IA (027.4) e o estado da chave e do kill switch. Só Master. */
export async function GET() {
  try {
    await requireMasterAdmin();
    return ok({
      settings: await getAiPricingSettings(),
      routerKeyConfigured: Boolean(routerApiKey()),
      enabled: saasAiEnabled(),
    });
  } catch (error) {
    return aiResponse(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireMasterAdmin();
    const body = await req.json().catch(() => null);
    return ok({ settings: await saveAiPricingSettings(body, me.id) });
  } catch (error) {
    return aiResponse(error);
  }
}
