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
import { handleApiError } from "@/lib/api";
import { signContractByShareToken } from "@/lib/contratos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  signedByName: z.string().trim().min(1, "Informe seu nome completo").max(160),
  signedByDocument: z.string().trim().max(32).optional(),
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
    const { signedByName, signedByDocument } = bodySchema.parse(
      await req.json(),
    );

    const contract = await signContractByShareToken(token, {
      ip: clientIp(req),
      userAgent: req.headers.get("user-agent"),
      signedByName,
      signedByDocument: signedByDocument || null,
    });

    return NextResponse.json({ status: contract.status });
  } catch (error) {
    return handleApiError(error);
  }
}
