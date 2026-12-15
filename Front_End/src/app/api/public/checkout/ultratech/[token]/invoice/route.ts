/**
 * POST /api/public/checkout/ultratech/[token]/invoice — passo de pagamento do
 * checkout do site da Ultratech. Cria (ou reaproveita) a Invoice do pedido no
 * espaço `solar` e devolve o caminho da cobrança pública. O token assinado é a
 * única credencial; nada do corpo é lido (valor e escopo vêm do banco).
 *
 * Público, com rate limit por IP. Token inválido, expirado ou de outro pedido
 * → 404 genérico; pedido já pago → 409.
 */

import { NextRequest, NextResponse } from "next/server";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { ensureUltratechCheckoutInvoice } from "@backend/lib/intake/ultratech-checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const rl = rateLimit(
      `checkout-ultratech-invoice:${getClientIp(req)}`,
      10,
      60_000,
    );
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
    const result = await ensureUltratechCheckoutInvoice(token);
    return NextResponse.json({ ok: true, chargeUrl: result.chargeUrl });
  } catch (error) {
    return handleApiError(error);
  }
}
