import { NextRequest } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { SaasBillingError } from "@backend/lib/saas-billing/types";
import { adminReleases } from "@backend/lib/saas-billing/version-admin";
import { billingResponse, guardMutation, ok } from "../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Libera ou retira uma versão de oferta (canais `signup_default` e
 * `migration_target`). Master com 2FA. Só versão publicada e sem preço
 * comercial aprovado. FECHADA EM PRODUÇÃO: responde 404 com
 * `NODE_ENV=production`, antes de olhar a sessão.
 */
export async function POST(req: NextRequest) {
  try {
    if (process.env.NODE_ENV === "production") {
      throw new SaasBillingError("BILLING_DISABLED", "indisponível");
    }
    guardMutation(req);
    const me = await requireMasterAdmin();
    const body = await req.json().catch(() => null);
    return ok(await adminReleases(me.id, { body }));
  } catch (error) {
    return billingResponse(error);
  }
}
