/**
 * GET/POST /api/public/propostas/cadastro/[token] — cadastro depois do
 * pagamento (Feature-062). O token é a credencial. Não grava preço e não
 * decide sozinho que o pagamento foi confirmado.
 */

import { NextRequest, NextResponse } from "next/server";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import {
  completeProposalRegistration,
  getRegistrationView,
} from "@backend/lib/propostas/registration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { token } = await params;
    const view = await getRegistrationView(token);
    return NextResponse.json(view, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { token } = await params;
    const limite = rateLimit(
      `proposal-registration:${getClientIp(req)}`,
      5,
      10 * 60_000,
    );
    if (!limite.ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde e tente de novo." },
        {
          status: 429,
          headers: { "Retry-After": String(limite.retryAfterSeconds) },
        },
      );
    }
    await completeProposalRegistration(token, await req.json());
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
