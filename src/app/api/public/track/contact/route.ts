/**
 * POST /api/public/track/contact — contraparte server-side (CAPI) do clique
 * intencional num CTA de WhatsApp (`MetaContactLink`/`trackMetaContact`, ver
 * src/lib/tracking/fbq.ts). Recebe o mesmo `event_id` já usado no Pixel do
 * navegador para a Meta deduplicar as duas cópias do evento `Contact`.
 *
 * Endpoint público (sem auth), chamado via `fetch(..., {keepalive: true})` —
 * nunca bloqueia o clique do usuário. Sem dados pessoais no corpo (é um
 * clique, não um formulário); honeypot não se aplica aqui.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { sendMetaCapiEvent } from "@/lib/tracking/metaCapi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  eventId: z.string().trim().min(1).max(100),
  source: z.string().trim().min(1).max(80),
  pageUrl: z.string().trim().max(500).optional(),
});

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(req: NextRequest) {
  try {
    const ip = clientIp(req);
    const rl = rateLimit(`track-contact:${ip}`, 20, 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Muitas solicitações." },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        },
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }
    const { eventId, source, pageUrl } = parsed.data;

    await sendMetaCapiEvent(req, {
      eventId,
      eventName: "Contact",
      eventSourceUrl:
        pageUrl ||
        req.headers.get("referer") ||
        "https://leadforgedigital.com.br/",
      fallbackPath: "/",
      customData: { content_name: "whatsapp", source },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
