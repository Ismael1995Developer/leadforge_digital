/**
 * POST /api/cron/checkout-abandono — registra o abandono de checkouts
 * self-service parados em "Checkout iniciado" (PR 4E.8). Não cobra, não move e
 * não apaga nada: só a trilha (`checkout.abandoned`) e a próxima ação do
 * negócio. Idempotente. Mesmo padrão de proteção dos demais crons
 * (`x-cron-secret` = CRON_SECRET; 503 sem o segredo).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { BILLING_SPACES } from "@backend/lib/cobranca";
import { sweepAbandonedCheckouts } from "@backend/lib/checkout/abandonment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Rotina desativada: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    let evaluated = 0;
    let abandoned = 0;
    for (const space of BILLING_SPACES) {
      const result = await sweepAbandonedCheckouts(space);
      evaluated += result.evaluated;
      abandoned += result.abandoned;
    }
    return NextResponse.json({ ok: true, evaluated, abandoned });
  } catch (error) {
    return handleApiError(error);
  }
}
