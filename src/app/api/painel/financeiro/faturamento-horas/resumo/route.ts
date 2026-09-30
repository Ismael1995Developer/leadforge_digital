import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  getMonthlyDraftSetting,
  hourlyBillingScope,
} from "@/lib/faturamento-horas/repository";
import { getHourlyDashboardCards } from "@/lib/faturamento-horas/reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — cards do mês corrente + estado do rascunho mensal automático. */
export async function GET() {
  try {
    const access = await requireFinance("read");
    const scope = hourlyBillingScope(access);
    const [cards, monthlyDraft] = await Promise.all([
      getHourlyDashboardCards(scope),
      getMonthlyDraftSetting(scope),
    ]);
    return NextResponse.json({
      cards,
      monthlyDraft,
      supported: access.space.clientScope !== "NONE",
    });
  } catch (error) {
    return handleApiError(error);
  }
}
