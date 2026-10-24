import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getPlanejamentosReport } from "@backend/lib/relatorios/planejamentos-report";
import { planejamentosReportQuerySchema } from "@backend/lib/relatorios/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/relatorios/planejamentos?from&to&planId&page&pageSize
 * Relatório agregado de Planejamentos de Projeto (ProjectPlan) do espaço
 * ativo — período opcional (por `startDate`); sem período, lista todos.
 * `planId` filtra a 1 registro (tela de detalhe) — mesma função/agregação
 * da listagem.
 */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const parsed = planejamentosReportQuerySchema.safeParse(
      Object.fromEntries(searchParams),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const { from, to, ...rest } = parsed.data;
    const [start, end] = from && to && from > to ? [to, from] : [from, to];
    const report = await getPlanejamentosReport({
      from: start,
      to: end,
      ...rest,
    });
    return NextResponse.json({ report });
  } catch (error) {
    return handleApiError(error);
  }
}
