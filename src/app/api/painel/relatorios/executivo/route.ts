import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  assertReportAvailable,
  resolveReportContext,
} from "@/lib/relatorios/context";
import { getExecutiveReport } from "@/lib/relatorios/executive-report";
import { normalizeRange } from "@/lib/relatorios/period";
import { reportFiltersQuerySchema } from "@/lib/relatorios/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/relatorios/executivo?from&to&userId&projectPlanId
 * Resumo executivo do espaço ativo (tenant e espaço sempre da sessão).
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
    assertReportAvailable(ctx.space, "executivo");
    const { from, to, ...rest } = parsed.data;
    const report = await getExecutiveReport(ctx, {
      ...rest,
      ...normalizeRange(from, to),
    });
    return NextResponse.json({ report });
  } catch (error) {
    return handleApiError(error);
  }
}
