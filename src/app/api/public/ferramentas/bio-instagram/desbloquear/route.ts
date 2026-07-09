/**
 * POST /api/public/ferramentas/bio-instagram/desbloquear — chamado depois
 * que o checkout aprova o pagamento (Payment.reference = visitorToken).
 * Concede +3 créditos e já gera a bio real do visitante com 1 deles (ver
 * bio-instagram/repository.ts unlockAndGenerate). Idempotente — reenvios
 * com o mesmo paymentId nunca concedem créditos nem geram 2x.
 *
 * O pagamento já foi aprovado nesse ponto — se a IA falhar aqui, o cliente
 * já pagou, então a resposta deixa claro que os créditos foram concedidos
 * mesmo que a geração em si tenha falhado (ele pode gerar de novo na home
 * sem pagar de novo).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError, ServiceUnavailableError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { desbloquearSchema } from "@/lib/bio-instagram/validation";
import { unlockAndGenerate } from "@/lib/bio-instagram/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(req: NextRequest) {
  try {
    const rl = rateLimit(
      `bio-instagram-desbloquear:${clientIp(req)}`,
      10,
      60_000,
    );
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
    const data = desbloquearSchema.parse(body);

    let result;
    try {
      result = await unlockAndGenerate({
        visitorToken: data.visitorToken,
        paymentId: data.paymentId,
        handle: data.handle || undefined,
        activity: data.activity,
        audience: data.audience || undefined,
        goal: data.goal,
        style: data.style,
        contactName: data.contactName || undefined,
        contactEmail: data.contactEmail || undefined,
        contactWhatsapp: data.contactWhatsapp || undefined,
        consent: data.consent,
      });
    } catch (err) {
      if (err instanceof ServiceUnavailableError) throw err;
      console.error("[bio-instagram/desbloquear] falha ao gerar:", err);
      return NextResponse.json(
        {
          error:
            "Pagamento aprovado, mas não conseguimos gerar sua bio agora. Volte à home e clique em gerar novamente — o crédito já está disponível.",
        },
        { status: 502 },
      );
    }

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
