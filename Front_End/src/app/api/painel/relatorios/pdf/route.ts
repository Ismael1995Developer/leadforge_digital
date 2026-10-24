import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { resolveReportContext } from "@backend/lib/relatorios/context";
import {
  buildReportSnapshot,
  reportFileName,
} from "@backend/lib/relatorios/export-snapshot";
import { renderReportPdf } from "@backend/lib/relatorios/report-pdf";
import { reportPdfQuerySchema } from "@backend/lib/relatorios/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/relatorios/pdf?tipo&from&to&userId&projectPlanId
 * PDF do relatório com os MESMOS dados da tela (mesmo read-model, mesmo
 * contexto de sessão). Colaborador recebe o PDF sem dados financeiros.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireAuth();
    const parsed = reportPdfQuerySchema.safeParse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { tipo, ...filters } = parsed.data;
    const ctx = await resolveReportContext(me);
    const snapshot = await buildReportSnapshot(tipo, ctx, filters);
    const bytes = await renderReportPdf(snapshot);

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${reportFileName(tipo, filters)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
