/**
 * POST /api/public/contratos/[token]/assinar — assinatura interna auditada
 * (§15). Captura IP/user-agent e a identificação autodeclarada do
 * signatário (sem provedor de assinatura eletrônica real — decisão
 * travada, fica pra sub-fase 8b). A validação de transição (bloqueia
 * assinar contrato já assinado/cancelado) fica em
 * lib/contratos.signContractByShareToken.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { signContractByShareToken } from "@backend/lib/contratos/repository";
import { resolveNextStepForContract } from "@backend/lib/propostas/initial-charge-invoice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  signedByName: z.string().trim().min(1, "Informe seu nome completo").max(160),
  signedByDocument: z.string().trim().max(32).optional(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await params;
    const { signedByName, signedByDocument } = bodySchema.parse(
      await req.json(),
    );

    const contract = await signContractByShareToken(token, {
      ip: getClientIp(req),
      userAgent: req.headers.get("user-agent"),
      signedByName,
      signedByDocument: signedByDocument || null,
    });

    // Assinado: se há cobrança inicial pendente, `next` leva ao pagamento
    // (`/cobranca/<token>`); sem cobrança, NONE. Falha ao resolver não desfaz
    // a assinatura.
    const next = await resolveNextStepForContract(contract).catch(() => ({
      kind: "NONE" as const,
      url: null,
    }));
    return NextResponse.json({ status: contract.status, next });
  } catch (error) {
    return handleApiError(error);
  }
}
