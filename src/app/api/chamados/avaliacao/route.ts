/**
 * POST /api/chamados/avaliacao — avaliação do atendimento (2D), nota 1–5 e
 * comentário opcional. PÚBLICO: o token do e-mail de encerramento é a
 * credencial (hash, uso único, um por ciclo). Não reabre o chamado nem mexe
 * em SLA, financeiro ou motivo do encerramento.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { closureFeedbackSchema } from "@/lib/tickets/validation";
import { submitFeedback } from "@/lib/tickets/closure-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

const STATE_MESSAGES = {
  ALREADY_SENT: "A avaliação deste atendimento já foi registrada. Obrigado!",
  EXPIRED: "O prazo para avaliar este atendimento terminou.",
  UNAVAILABLE: "Este atendimento não está mais disponível para avaliação.",
  NOT_FOUND: "Link inválido ou já utilizado.",
} as const;

export async function POST(req: NextRequest) {
  try {
    const limit = rateLimit(`chamado-avaliacao:${clientIp(req)}`, 10, 60_000);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde um momento." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        },
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = closureFeedbackSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Escolha uma nota de 1 a 5." },
        { status: 400 },
      );
    }

    const result = await submitFeedback({
      token: parsed.data.token,
      rating: parsed.data.rating,
      comment: parsed.data.comment ?? null,
    });
    if (result.outcome !== "SAVED") {
      return NextResponse.json(
        { error: STATE_MESSAGES[result.outcome] },
        { status: 409 },
      );
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
