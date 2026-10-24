/**
 * Detalhe de um `TechnicalLogEvent` (Fase 7.6) — exclusivo de Administrador
 * Master. Retorna só o que já está persistido (já sanitizado na gravação);
 * nunca busca dado adicional de `User`/`Client` pra enriquecer a resposta.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getTechnicalLogDetail } from "@backend/lib/observability/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireMasterAdmin();

    const { id } = await params;
    const log = await getTechnicalLogDetail(id);
    if (!log) throw new NotFoundError("Log técnico não encontrado.");

    return NextResponse.json({ log });
  } catch (error) {
    return handleApiError(error);
  }
}
