import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  assertReportAvailable,
  resolveReportContext,
} from "@backend/lib/relatorios/context";
import { getProjectsReport } from "@backend/lib/relatorios/projects-report";
import { normalizeRange } from "@backend/lib/relatorios/period";
import { reportFiltersQuerySchema } from "@backend/lib/relatorios/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/relatorios/projetos?from&to&userId&projectPlanId
 * Indicadores de Projetos do espaço ativo (mesmo read-model da área
 * Projetos). Valor faturável por projeto só para admin.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireAuth();
    const parsed = reportFiltersQuerySchema.safeParse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const ctx = await resolveReportContext(me);
    assertReportAvailable(ctx.space, "projetos");
    const { from, to, ...rest } = parsed.data;
    const report = await getProjectsReport(ctx, {
      ...rest,
      ...normalizeRange(from, to),
    });
    return NextResponse.json({ report });
  } catch (error) {
    return handleApiError(error);
  }
}
