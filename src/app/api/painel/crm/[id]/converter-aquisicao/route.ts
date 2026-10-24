/**
 * POST /api/painel/crm/[id]/converter-aquisicao — converte o negócio em
 * cliente de Aquisição Digital (etapa "Checkout iniciado") com o pacote
 * escolhido. O preço sai do pacote, no servidor. Idempotente por estado:
 * negócio já convertido responde 409.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { convertDealToAcquisition } from "@backend/lib/crm/acquisition-conversion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  sitePackageId: z.string().trim().min(1, "Escolha um pacote.").max(60),
});

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Escolha um pacote.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await convertDealToAcquisition({
      dealId: id,
      sitePackageId: parsed.data.sitePackageId,
      userId: user.id,
    });
    return NextResponse.json({ conversion: result });
  } catch (error) {
    return handleApiError(error);
  }
}
