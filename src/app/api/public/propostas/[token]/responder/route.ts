/**
 * POST /api/public/propostas/[token]/responder — aceite/recusa público
 * auditado (§13). Captura IP/user-agent e, no aceite, a forma de pagamento
 * escolhida (afeta o valor cobrado — Pix aplica 5% real, §14). A validação
 * de transição (bloqueia responder proposta expirada/já decidida) fica em
 * lib/propostas.acceptOrDeclineProposal.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { acceptOrDeclineProposal } from "@backend/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  action: z.enum(["ACCEPT", "DECLINE"]),
  paymentMethod: z
    .enum(["pix", "credit_card", "debit_card", "boleto"])
    .optional(),
  // Versão que a página mostrou; opcional para a página aberta antes do
  // deploy que passou a mandá-la continuar respondendo.
  version: z.number().int().positive().optional(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await params;
    const { action, paymentMethod, version } = bodySchema.parse(
      await req.json(),
    );

    const proposal = await acceptOrDeclineProposal(token, action, {
      ip: getClientIp(req),
      userAgent: req.headers.get("user-agent"),
      paymentMethod: paymentMethod ?? null,
      expectedVersion: version,
    });

    // `contractWarning` presente = aceite registrado, mas o contrato não pôde
    // ser gerado/enviado (cliente sem e-mail válido, falha no envio). O aceite
    // NÃO é desfeito por isso. `next` diz o que o cliente faz em seguida:
    // pagar (`/cobranca/<token>`), assinar (`/contrato/<token>`) ou nada. É
    // derivado do estado real no servidor — repetir o aceite devolve o mesmo.
    return NextResponse.json({
      status: proposal.status,
      contractWarning: proposal.contractWarning,
      next: proposal.nextStep ?? { kind: "NONE", url: null },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
