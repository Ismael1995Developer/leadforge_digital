import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { resolveReportContext } from "@backend/lib/relatorios/context";
import { getTarefasReport } from "@backend/lib/relatorios/tarefas-report";
import { tarefasReportQuerySchema } from "@backend/lib/relatorios/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/relatorios/tarefas?from&to&status&assigneeId&priority&projectPlanId&page&pageSize
 * Relatório agregado de Tarefas do espaço ativo — visível a qualquer membro
 * autenticado do espaço, mesmo escopo de quem já enxerga o board de Tarefas
 * (nenhuma tarefa de outro tenant/espaço nunca é filtrável a partir daqui).
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireAuth();
    const { searchParams } = new URL(req.url);
    const parsed = tarefasReportQuerySchema.safeParse(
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
    const report = await getTarefasReport(
      { from: start, to: end, ...rest },
      await resolveReportContext(me),
    );
    return NextResponse.json({ report });
  } catch (error) {
    return handleApiError(error);
  }
}
