import { NextRequest, NextResponse } from "next/server";
import { requireTicketsUser } from "@backend/lib/tickets/scope";
import { handleApiError } from "@backend/lib/api";
import { normalizeRange } from "@backend/lib/relatorios/period";
import { helpdeskReportQuerySchema } from "@backend/lib/relatorios/validation";
import { loadHelpdeskSection } from "@backend/lib/relatorios/helpdesk-report";
import { resolveHelpdeskAccess } from "@backend/lib/relatorios/helpdesk-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/relatorios/helpdesk?secao=…&from&to&userId&projectPlanId&clientId
 * Relatórios do Help Desk (2E), uma seção por chamada. Valores só para quem
 * tem Financeiro/read; custo e margem só para owner/Master.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireTicketsUser();
    const parsed = helpdeskReportQuerySchema.safeParse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { secao, from, to, ...rest } = parsed.data;
    const { ctx, access } = await resolveHelpdeskAccess(me, secao);
    const result = await loadHelpdeskSection(
      secao,
      ctx,
      { ...rest, ...normalizeRange(from, to) },
      access,
    );
    return NextResponse.json({
      report: {
        ...result,
        canSeeFinance: access.finance !== null,
        canSeeCost: access.finance?.canSeeCost ?? false,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
