/**
 * POST /api/painel/contratos/[id]/enviar — transiciona DRAFT → SENT
 * explicitamente (§15). Ação intencional do comercial, distinta do fallback
 * automático ao abrir o link público (markSentByShareToken). Ver
 * lib/contratos.sendContract.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { sendContract } from "@/lib/contratos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const contract = await sendContract(id);
    return NextResponse.json({ contract });
  } catch (error) {
    return handleApiError(error);
  }
}
