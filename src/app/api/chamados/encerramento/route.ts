/**
 * POST /api/chamados/encerramento — resposta do solicitante ao pedido de
 * confirmação da conclusão (2D): confirmar ou pedir correção.
 *
 * PÚBLICO de propósito: o token do e-mail é a credencial (hash no banco, uso
 * único, preso ao ciclo). POST e não GET pelo mesmo motivo de
 * `/api/chamados/aprovacao`: scanners de link fazem prefetch — o link abre
 * uma página, e a decisão exige um clique deliberado.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { closureResponseSchema } from "@/lib/tickets/validation";
import { respondToClosure } from "@/lib/tickets/closure-repository";
import {
  notifyClosureContested,
  sendClosureCompletedEmail,
} from "@/lib/tickets/closure-notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

const STATE_MESSAGES = {
  ANSWERED: "Esta solicitação já foi respondida.",
  CLOSED: "Este chamado já foi encerrado.",
  EXPIRED:
    "O prazo para responder terminou. Fale com a equipe se precisar de ajuda.",
  SUPERSEDED: "Esta solicitação de confirmação não está mais ativa.",
  NOT_FOUND: "Link inválido ou já respondido.",
} as const;

export async function POST(req: NextRequest) {
  try {
    const limit = rateLimit(
      `chamado-encerramento:${clientIp(req)}`,
      10,
      60_000,
    );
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
    const parsed = closureResponseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Link inválido." }, { status: 400 });
    }

    const result = await respondToClosure({
      token: parsed.data.token,
      action: parsed.data.action,
      reason: parsed.data.reason ?? null,
    });

    if (result.outcome !== "ACCEPTED" && result.outcome !== "CONTESTED") {
      // 409 para todos os estados: o status HTTP não confirma quais tokens existem.
      return NextResponse.json(
        { error: STATE_MESSAGES[result.outcome] },
        { status: 409 },
      );
    }

    // Depois do commit, best-effort: e-mail/sino nunca desfazem a resposta.
    if (result.outcome === "ACCEPTED") {
      await sendClosureCompletedEmail(result.cycleId);
    } else {
      await notifyClosureContested(result.cycleId);
    }

    return NextResponse.json({ ok: true, outcome: result.outcome });
  } catch (error) {
    return handleApiError(error);
  }
}
