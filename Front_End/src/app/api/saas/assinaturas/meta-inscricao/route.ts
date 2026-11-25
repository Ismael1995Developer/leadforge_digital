/**
 * POST /api/saas/assinaturas/meta-inscricao
 *
 * A página de checkout chama isto quando a cobrança já aparece como paga.
 * O servidor confere a cobrança da organização do titular antes de avisar a
 * Meta. O corpo não traz preço: o valor é o da cobrança.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { organizationIdForUser } from "@backend/lib/client-hub/access";
import { prisma } from "@backend/lib/prisma";
import { hasMarketingConsentFromRequest } from "@backend/lib/tracking/cookieConsent";
import {
  readLegisproAttribution,
  sendLegisproSubscribe,
} from "@backend/lib/tracking/legispro-subscribe";
import { billingResponse, guardMutation, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  chargeId: z.string().trim().min(8).max(40),
});

export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return ok({ status: "skipped" });

    const organization = await organizationIdForUser(me.id);
    if (!organization) return ok({ status: "skipped" });

    const charge = await prisma.saasCharge.findFirst({
      where: {
        id: parsed.data.chargeId,
        organizationId: organization.id,
        status: "paid",
        currency: "BRL",
        amountCents: { gt: 0 },
        subscription: { product: { key: "erp_juridico" } },
      },
      select: {
        id: true,
        amountCents: true,
        packageCode: true,
        billingCycle: true,
      },
    });
    if (!charge) return ok({ status: "skipped" });

    const attribution = readLegisproAttribution(
      req.cookies.get("lp_meta_attr")?.value,
    );
    const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    const status = await sendLegisproSubscribe({
      requestUrl: req.url,
      marketingConsent:
        hasMarketingConsentFromRequest(req) ||
        req.cookies.get("lp_mkt_consent")?.value === "granted",
      chargeId: charge.id,
      amountCents: charge.amountCents,
      packageCode: charge.packageCode,
      billingCycle: charge.billingCycle,
      fbp: attribution.fbp,
      fbc: attribution.fbc,
      clientIp: forwarded || null,
      userAgent: req.headers.get("user-agent"),
    });
    return ok({ status });
  } catch (error) {
    return billingResponse(error);
  }
}
