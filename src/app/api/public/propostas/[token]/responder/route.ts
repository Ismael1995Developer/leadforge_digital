/**
 * POST /api/public/propostas/[token]/responder — aceite/recusa público
 * auditado (§13). Captura IP/user-agent e, no aceite, a forma de pagamento
 * escolhida (afeta o valor cobrado — Pix aplica 5% real, §14). A validação
 * de transição (bloqueia responder proposta expirada/já decidida) fica em
 * lib/propostas.acceptOrDeclineProposal.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { acceptOrDeclineProposal } from "@/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  action: z.enum(["ACCEPT", "DECLINE"]),
  paymentMethod: z
    .enum(["pix", "credit_card", "debit_card", "boleto"])
    .optional(),
});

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
    const { token } = await params;
    const { action, paymentMethod } = bodySchema.parse(await req.json());

    const proposal = await acceptOrDeclineProposal(token, action, {
      ip: clientIp(req),
      userAgent: req.headers.get("user-agent"),
      paymentMethod: paymentMethod ?? null,
    });

    // `contractWarning` presente = aceite registrado, mas o contrato não pôde
    // ser gerado/enviado (cliente sem e-mail válido, falha no envio). O aceite
    // NÃO é desfeito por isso — e, sem contrato assinado, nada é cobrado.
    return NextResponse.json({
      status: proposal.status,
      contractWarning: proposal.contractWarning,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
