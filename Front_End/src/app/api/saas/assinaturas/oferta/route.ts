import { NextRequest } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { getOrganizationOffer } from "@backend/lib/saas-billing/self-service";
import { billingResponse, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Planos e valores que a organização do titular pode contratar (a versão
 * congelada no vínculo dela). Só leitura; a organização vem da sessão.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const productKey = req.nextUrl.searchParams.get("productKey");
    return ok(
      await getOrganizationOffer(me.id, { productKey }, { now: new Date() }),
    );
  } catch (error) {
    return billingResponse(error);
  }
}
