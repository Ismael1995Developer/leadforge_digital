/**
 * POST /api/painel/tickets/:id/reenviar-abertura — reenvia o aviso de nova OS.
 *
 * Só faz sentido quando o envio original FALHOU ou não tinha destinatário. Se
 * o aviso já saiu, esta rota responde que já saiu e NÃO envia nada: reenviar
 * seria exatamente a duplicidade que o registro de entrega existe para evitar.
 *
 * Admin apenas (`requireAdmin`): reenviar dispara e-mail do servidor. O
 * chamado é buscado por `getTicket`, que escopa tenant e espaço — um id de
 * outro espaço dá 404 antes de qualquer envio, sem confirmar que existe.
 *
 * O reenvio tem LIMITE (cooldown por OS, teto por OS, por usuário e por
 * tenant — ver `RESEND_LIMITS`), persistente no banco e portanto único entre
 * instâncias. Estourado, responde 429 com `Retry-After` e não envia nada.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTicketsAdmin } from "@backend/lib/tickets/scope";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getTicket } from "@backend/lib/tickets/repository";
import { deliverOpeningEmail } from "@backend/lib/tickets/opening-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const me = await requireTicketsAdmin();
    const { id } = await params;

    const ticket = await getTicket(id);
    if (!ticket) throw new NotFoundError("Chamado não encontrado");

    const r = await deliverOpeningEmail(ticket.id, {
      trigger: "RESEND",
      requestedById: me.id,
    });
    switch (r.outcome) {
      case "SENT":
        return NextResponse.json({
          ok: true,
          outcome: r.outcome,
          message: "Aviso reenviado à equipe.",
        });
      case "ALREADY_SENT":
        return NextResponse.json({
          ok: true,
          outcome: r.outcome,
          message:
            "O aviso já foi enviado — nada foi reenviado, para não duplicar.",
        });
      case "IN_PROGRESS":
        return NextResponse.json(
          {
            ok: false,
            outcome: r.outcome,
            error: "Já existe um envio em andamento. Aguarde um instante.",
          },
          { status: 409 },
        );
      case "RATE_LIMITED":
        return NextResponse.json(
          {
            ok: false,
            outcome: r.outcome,
            reason: r.reason,
            error: r.message,
            retryAfterSeconds: r.retryAfterSeconds,
          },
          {
            status: 429,
            headers: { "Retry-After": String(r.retryAfterSeconds) },
          },
        );
      case "SKIPPED":
        return NextResponse.json(
          { ok: false, outcome: r.outcome, error: r.message },
          { status: 422 },
        );
      case "FAILED":
        // 502: o servidor de e-mail recusou. A mensagem é a CATEGORIA
        // acionável, nunca o erro cru do SMTP.
        return NextResponse.json(
          { ok: false, outcome: r.outcome, error: r.message },
          { status: 502 },
        );
      case "NOT_FOUND":
        throw new NotFoundError("Chamado não encontrado");
    }
  } catch (error) {
    return handleApiError(error);
  }
}
