import { NextRequest, NextResponse } from "next/server";
import { getClientIp } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import {
  isMercadoPagoMode,
  resolveSaasBillingMode,
} from "@backend/lib/saas-billing/mode";
import { getSaasBillingProvider } from "@backend/lib/saas-billing/provider/registry";
import {
  processReceivedEvents,
  receiveWebhook,
} from "@backend/lib/saas-billing/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
/** Notificação do Mercado Pago tem poucas centenas de bytes. */
const MAX_BODY_BYTES = 16 * 1024;
const PER_IP_PER_MINUTE = 120;

/**
 * Webhook do Mercado Pago para as assinaturas SaaS (Feature-022.5).
 *
 * ROTA PÚBLICA POR DECISÃO: quem chama é o Mercado Pago, sem sessão. A defesa é
 * a assinatura (`x-signature`, HMAC com `SAAS_MERCADOPAGO_WEBHOOK_SECRET`,
 * janela de ±5 min, fail-closed sem segredo), o limite por IP e a releitura: o
 * corpo nunca é fonte de verdade e nunca é gravado nem logado (só digest).
 *
 * - Fora de `SAAS_BILLING_MODE=sandbox|live` (com credenciais): 404. Em produção
 *   só `live` responde.
 * - Assinatura inválida ou ausente: 401 sem dizer o motivo.
 * - Evento repetido: 200 (o Mercado Pago não reenvia).
 * - Falha interna ao processar: o evento fica gravado e a conciliação o
 *   retoma; a resposta continua 200 para não gerar tempestade de reenvio.
 */
export async function POST(req: NextRequest) {
  const now = new Date();
  if (!isMercadoPagoMode(resolveSaasBillingMode())) {
    return new NextResponse(null, { status: 404, headers: NO_STORE });
  }
  const provider = getSaasBillingProvider();
  if (!provider) {
    return new NextResponse(null, { status: 404, headers: NO_STORE });
  }

  try {
    const limited = await consumeSharedRateLimit(
      `saas-mp-webhook:${getClientIp(req)}`,
      PER_IP_PER_MINUTE,
      60_000,
    );
    if (!limited.ok) {
      return new NextResponse(null, { status: 429, headers: NO_STORE });
    }

    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > MAX_BODY_BYTES) {
      return new NextResponse(null, { status: 413, headers: NO_STORE });
    }
    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return new NextResponse(null, { status: 413, headers: NO_STORE });
    }

    const received = await receiveWebhook(prisma, {
      provider,
      rawBody,
      headers: {
        "x-signature": req.headers.get("x-signature") ?? undefined,
        "x-request-id": req.headers.get("x-request-id") ?? undefined,
      },
      now,
    });
    if (!received.accepted) {
      const status = received.reason === "malformed_body" ? 400 : 401;
      return new NextResponse(null, { status, headers: NO_STORE });
    }

    if (!received.duplicate && received.eventRowId) {
      try {
        await processReceivedEvents(prisma, {
          provider,
          now,
          onlyEventIds: [received.eventRowId],
        });
      } catch {
        // O evento já está gravado; a conciliação o retoma.
      }
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch {
    return new NextResponse(null, { status: 500, headers: NO_STORE });
  }
}
