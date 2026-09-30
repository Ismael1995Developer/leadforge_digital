import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import { hourlyBillingScope } from "@/lib/faturamento-horas/repository";
import { getHourlyReport } from "@/lib/faturamento-horas/reports";
import { reportFiltersSchema } from "@/lib/faturamento-horas/validation";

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
