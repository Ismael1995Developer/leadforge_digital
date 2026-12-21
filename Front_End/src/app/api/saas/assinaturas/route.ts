import { NextRequest } from "next/server";
import { assertRegistrationDataComplete } from "@backend/lib/saas-signup/registration-data-repository";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { getStatus, subscribe } from "@backend/lib/saas-billing/self-service";
import { prisma } from "@backend/lib/prisma";
import { hasMarketingConsentFromRequest } from "@backend/lib/tracking/cookieConsent";
import { readLegisproAttribution } from "@backend/lib/tracking/legispro-registration";
import { rememberSubscribeAttribution } from "@backend/lib/tracking/saas-subscribe";
import { billingResponse, guardMutation, ok } from "./respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Status das assinaturas da organização do titular. Modo simulado apenas. */
export async function GET() {
  try {
    const me = await requireSessionAuth();
    return ok(await getStatus(me.id, { now: new Date() }));
  } catch (error) {
    return billingResponse(error);
  }
}

/**
 * Contrata (assinatura pendente + primeira cobrança, sem direito pago).
 * Exige `Idempotency-Key`, cotação com hash e aceite dos termos. Nunca recebe
 * organização, valor ou moeda.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    // Feature-077: teste pelo Google só paga com os dados cadastrais.
    await assertRegistrationDataComplete(prisma, me.id);
    const body = await req.json().catch(() => null);
    const result = await subscribe(
      me.id,
      { body, idempotencyKey: req.headers.get("idempotency-key") },
      { now: new Date() },
    );
    await rememberMarketingDecision(req, result.subscription.id);
    return ok(result, result.created ? 201 : 200);
  } catch (error) {
    return billingResponse(error);
  }
}

/**
 * Feature-061: o webhook do pagamento não tem cookie. A decisão de marketing
 * (LeadForge ou landing do LegisPro), fbp/fbc e o user-agent ficam guardados
 * aqui, só com aceite, para o Subscribe sair pelo servidor. Nunca falha a
 * contratação.
 */
async function rememberMarketingDecision(
  req: NextRequest,
  subscriptionId: string,
): Promise<void> {
  const landing = readLegisproAttribution(
    req.cookies.get("lp_meta_attr")?.value,
  );
  await rememberSubscribeAttribution(prisma, {
    subscriptionId,
    marketingConsent:
      hasMarketingConsentFromRequest(req) ||
      req.cookies.get("lp_mkt_consent")?.value === "granted",
    fbp: req.cookies.get("_fbp")?.value ?? landing.fbp,
    fbc: req.cookies.get("_fbc")?.value ?? landing.fbc,
    userAgent: req.headers.get("user-agent"),
  });
}
