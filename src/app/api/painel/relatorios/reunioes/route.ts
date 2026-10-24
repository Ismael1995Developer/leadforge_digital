import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { resolveReportContext } from "@backend/lib/relatorios/context";
import { getReunioesReport } from "@backend/lib/relatorios/reunioes-report";
import { reunioesReportQuerySchema } from "@backend/lib/relatorios/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/relatorios/reunioes?from&to&status&responsavelId&page&pageSize
 * Relatório agregado de Reuniões do espaço ativo (mesmo escopo de quem já
 * enxerga a lista de Reuniões).
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireAuth();
    const { searchParams } = new URL(req.url);
    const parsed = reunioesReportQuerySchema.safeParse(
      Object.fromEntries(searchParams),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const { from, to, ...rest } = parsed.data;
    const [start, end] = from <= to ? [from, to] : [to, from];
    const report = await getReunioesReport(
      { from: start, to: end, ...rest },
      await resolveReportContext(me),
    );
    return NextResponse.json({ report });
  } catch (error) {
    return handleApiError(error);
  }
}
