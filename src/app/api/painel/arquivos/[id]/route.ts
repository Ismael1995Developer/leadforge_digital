/**
 * GET /api/painel/arquivos/[id]?html=1 — devolve o HTML completo do relatório
 * (para abrir/baixar). DELETE remove o relatório do histórico. Autenticado.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  getArchivedReportHtml,
  deleteArchivedReport,
} from "@backend/lib/retencao/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const report = await getArchivedReportHtml(id);
    if (!report) throw new NotFoundError("Relatório não encontrado");
    // Devolve o HTML cru para abrir numa nova aba / imprimir.
    return new NextResponse(report.html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await deleteArchivedReport(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
