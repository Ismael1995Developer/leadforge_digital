/**
 * POST /api/chamados/aprovacao — decisão do solicitante sobre um chamado que
 * ficou acima do limite de exposição.
 *
 * PÚBLICO de propósito: o token do e-mail É a credencial. Não há sessão
 * porque o solicitante não tem conta no painel.
 *
 * É POST, e não um GET no próprio link do e-mail, por um motivo concreto:
 * antivírus e scanners de link fazem prefetch de URLs em mensagens. Um GET
 * que aprovasse a cobrança seria disparado por um robô de segurança antes de
 * a pessoa sequer abrir o e-mail. O link abre uma PÁGINA; a decisão exige um
 * clique deliberado que vira este POST.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { clientDecisionSchema } from "@/lib/tickets/validation";
import { applyClientDecision, logTicketEvent } from "@/lib/tickets/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(req: NextRequest) {
  try {
    const ip = clientIp(req);
    // Rate limit por IP: o token é forte (32 bytes), mas isto encarece
    // qualquer tentativa de varredura de links de aprovação.
    const limit = rateLimit(`chamado-aprovacao:${ip}`, 10, 60_000);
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
    const parsed = clientDecisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Link inválido." }, { status: 400 });
    }

    const result = await applyClientDecision({
      token: parsed.data.token,
      decision: parsed.data.decision,
      ip,
      userAgent: req.headers.get("user-agent"),
    });

    if (result.outcome !== "APPLIED") {
      // Nunca distingue "não existe" de "expirado" no STATUS http — as três
      // situações devolvem 409 com a mensagem própria, para o link não virar
      // um oráculo que confirma quais tokens existem.
      const message =
        result.outcome === "ALREADY_USED"
          ? "Esta solicitação já foi respondida."
          : result.outcome === "EXPIRED"
            ? "Este link expirou. Fale com a equipe para receber um novo."
            : result.outcome === "SUPERSEDED"
              ? "Esta solicitação de aprovação não está mais ativa."
              : "Link inválido ou já respondido.";
      return NextResponse.json({ error: message }, { status: 409 });
    }

    const ticket = result.ticket;
    await logTicketEvent({
      space: ticket.space,
      ticketId: ticket.id,
      type:
        result.decision === "APPROVED"
          ? "ticket.client_approved"
          : "ticket.client_rejected",
      message: `Solicitante ${result.decision === "APPROVED" ? "aprovou" : "recusou"} a execução do chamado ${ticket.code}.`,
      metadata: { code: ticket.code, decision: result.decision },
    });

    return NextResponse.json({
      ok: true,
      decision: result.decision,
      code: ticket.code,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
