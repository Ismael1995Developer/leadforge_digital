import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import { hourlyBillingScope } from "@backend/lib/faturamento-horas/repository";
import { getHourlyReport } from "@backend/lib/faturamento-horas/reports";
import { reportFiltersSchema } from "@backend/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?startDate&endDate[&clientId&projectPlanId&ticketId&userId] —
 * horas, financeiro, projeto, chamado, cliente e estimado × realizado.
 * Custo e margem só voltam para quem vê dado sensível do Financeiro.
 */
export async function GET(req: NextRequest) {
  try {
    const access = await requireFinance("read");
    const filters = reportFiltersSchema.parse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    const report = await getHourlyReport(hourlyBillingScope(access), filters);
    return NextResponse.json({ report });
  } catch (error) {
    return handleApiError(error);
  }
}
