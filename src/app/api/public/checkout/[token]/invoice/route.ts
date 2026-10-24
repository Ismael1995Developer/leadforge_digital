/**
 * POST /api/public/checkout/[token]/invoice — passo de pagamento do checkout
 * self-service (PR 4E.5). Cria (ou reaproveita) a Invoice da compra e devolve
 * o caminho da cobrança pública. O token assinado é a única credencial; nada
 * do corpo é lido (valor, escopo e plano vêm do negócio congelado no banco).
 *
 * Público, com rate-limit por IP. Com a trava `SELF_SERVICE_CHECKOUT_ENABLED`
 * desligada responde 404 como se a rota não existisse.
 */

import { NextRequest, NextResponse } from "next/server";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { selfServiceCheckoutEnabled } from "@backend/lib/checkout/flag";
import { ensureCheckoutInvoice } from "@backend/lib/checkout/invoice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    if (!selfServiceCheckoutEnabled()) {
      return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
    }
    const rl = rateLimit(`checkout-invoice:${getClientIp(req)}`, 10, 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde alguns segundos." },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        },
      );
    }
    const { token } = await params;
    const result = await ensureCheckoutInvoice(token);
    return NextResponse.json({ ok: true, chargeUrl: result.chargeUrl });
  } catch (error) {
    return handleApiError(error);
  }
}
