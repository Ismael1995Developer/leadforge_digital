/**
 * POST /api/public/ferramentas/bio-instagram/creditos — chamado depois que o
 * checkout aprova o pagamento (Payment.reference = visitorToken). Concede
 * +3 créditos, libera as gerações grátis anteriores e, com consentimento,
 * cria o lead no CRM (ver bio-instagram/repository.ts grantCredits).
 * Idempotente — reenvios com o mesmo paymentId não duplicam créditos.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { grantCreditsSchema } from "@/lib/bio-instagram/validation";
import { grantCredits } from "@/lib/bio-instagram/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(req: NextRequest) {
  try {
    const rl = rateLimit(`bio-instagram-creditos:${clientIp(req)}`, 10, 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde um momento." },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        },
      );
    }

    const body = await req.json().catch(() => ({}));
    const data = grantCreditsSchema.parse(body);

    const result = await grantCredits({
      visitorToken: data.visitorToken,
      paymentId: data.paymentId,
      contactName: data.contactName || undefined,
      contactEmail: data.contactEmail || undefined,
      contactWhatsapp: data.contactWhatsapp || undefined,
      consent: data.consent,
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
