/**
 * POST /api/painel/propostas/[id]/enviar-email — envia (1º envio) ou
 * reenvia a proposta por e-mail com o link público, e só depois do SMTP
 * confirmar sucesso aciona a transição DRAFT → SENT existente (nunca
 * duplicada). Ver lib/propostas.sendProposalByEmail.
 *
 * Distinto de POST /api/painel/propostas/[id]/enviar (que só troca o
 * status, sem e-mail) — essa rota antiga fica intocada, ainda usada pela
 * rota machine/N8N e pelo disparo implícito de "copiar link"/WhatsApp.
 *
 * Falha de e-mail responde 200 com `sent: false` e o motivo: a proposta já
 * existe e continua disponível para copiar o link ou tentar de novo —
 * tratar isso como erro faria a interface sugerir que a proposta se perdeu.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { sendProposalByEmail } from "@backend/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const ip = getClientIp(req);
    const limit = rateLimit(`proposal-email:${user.id}:${ip}`, 20, 10 * 60_000);
    if (!limit.ok) {
      return NextResponse.json(
        {
          error: `Muitas tentativas seguidas. Tente novamente em ${limit.retryAfterSeconds}s.`,
        },
        { status: 429 },
      );
    }

    const { id } = await params;
    const result = await sendProposalByEmail(id, { userId: user.id });
    return NextResponse.json({
      proposal: result.proposal,
      sent: result.sent,
      sentTo: result.sentTo,
      error: result.error,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
