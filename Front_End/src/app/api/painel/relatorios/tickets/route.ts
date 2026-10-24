import { NextRequest, NextResponse } from "next/server";
import { requireTicketsUser } from "@backend/lib/tickets/scope";
import { handleApiError } from "@backend/lib/api";
import {
  assertReportAvailable,
  resolveReportContext,
} from "@backend/lib/relatorios/context";
import { getTicketsReport } from "@backend/lib/relatorios/tickets-report";
import { normalizeRange } from "@backend/lib/relatorios/period";
import { ticketsReportQuerySchema } from "@backend/lib/relatorios/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/relatorios/tickets?from&to&userId&projectPlanId&page&pageSize
 * Tickets e SLA do espaço ativo. Valores financeiros só voltam para admin —
 * decidido no read-model, não na tela.
 */
export async function GET(req: NextRequest) {
  try {
    const me = await requireTicketsUser();
    const parsed = ticketsReportQuerySchema.safeParse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const ctx = await resolveReportContext(me);
    assertReportAvailable(ctx.space, "tickets");
    const { from, to, ...rest } = parsed.data;
    const report = await getTicketsReport(ctx, {
      ...rest,
      ...normalizeRange(from, to),
    });
    return NextResponse.json({ report });
  } catch (error) {
    return handleApiError(error);
  }
}
