import { NextRequest, NextResponse } from "next/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { trustedClientIp } from "@backend/lib/public-origin";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { AgreementError } from "@backend/lib/saas-agreements/errors";
import {
  joinAgreementAtCheckout,
  loadAgreementOffer,
} from "@backend/lib/saas-agreements/join";
import {
  agreementJoinSchema,
  normalizeAgreementCode,
} from "@backend/lib/saas-agreements/validation";
import { billingResponse, guardMutation, ok } from "../respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** O checkout com convênio é só do LegisPro nesta fase. */
const PRODUCT_KEY = "erp_juridico";

function refused(error: unknown): NextResponse {
  if (error instanceof AgreementError) {
    return NextResponse.json(
      { error: error.message, code: "AGREEMENT_REFUSED" },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  return billingResponse(error);
}

/**
 * Feature-078: o que o convênio oferece e quais dados ele pede, para montar os
 * campos no checkout. Exige sessão e tem limite: não serve para listar códigos.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireSessionAuth();
    const limited = await consumeSharedRateLimit(
      `saas-convenio-ver:${me.id}`,
      30,
      15 * 60_000,
    );
    if (!limited.ok) throw new AgreementError("RATE_LIMITED");
    const code = normalizeAgreementCode(req.nextUrl.searchParams.get("codigo"));
    const offer = code
      ? await loadAgreementOffer(prisma, code, PRODUCT_KEY, new Date())
      : null;
    if (!offer) throw new AgreementError("NOT_FOUND");
    return ok({ convenio: offer });
  } catch (error) {
    return refused(error);
  }
}

/**
 * Feature-078: adesão pelo checkout, só para o desconto. A organização sai da
 * sessão. OAB e CPF viram HMAC no servidor; nada do corpo é logado.
 */
export async function POST(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireSessionAuth();
    const { codigo, ...identity } = agreementJoinSchema.parse(
      await req.json().catch(() => null),
    );
    const view = await joinAgreementAtCheckout(prisma, {
      userId: me.id,
      code: codigo,
      identity,
      productKey: PRODUCT_KEY,
      ip: trustedClientIp(req),
      now: new Date(),
    });
    return ok({ agreement: view });
  } catch (error) {
    return refused(error);
  }
}
