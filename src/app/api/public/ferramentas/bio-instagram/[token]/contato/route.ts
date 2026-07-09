/**
 * POST /api/public/ferramentas/bio-instagram/[token]/contato — registra o
 * contato (nome/e-mail/WhatsApp) coletado no passo de desbloqueio e, com
 * consentimento, cria o lead no CRM (ver bio-instagram/repository.ts
 * registerContact). Chamado antes de abrir o checkout — não depende do
 * pagamento ter sido aprovado.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { registerContactSchema } from "@/lib/bio-instagram/validation";
import { registerContact } from "@/lib/bio-instagram/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const rl = rateLimit(`bio-instagram-contato:${clientIp(req)}`, 10, 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde um momento." },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        },
      );
    }

    const { token } = await params;
    const body = await req.json().catch(() => ({}));
    const data = registerContactSchema.parse(body);

    await registerContact(token, {
      contactName: data.contactName || undefined,
      contactEmail: data.contactEmail || undefined,
      contactWhatsapp: data.contactWhatsapp || undefined,
      consent: data.consent,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
