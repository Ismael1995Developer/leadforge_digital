import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  getMonthlyAutoInvoiceSetting,
  getMonthlyDraftSetting,
  hourlyBillingScope,
} from "@/lib/faturamento-horas/repository";
import { getHourlyDashboardCards } from "@/lib/faturamento-horas/reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — cards do mês corrente + estado do fechamento mensal automático. */
export async function GET() {
  try {
    const access = await requireFinance("read");
    const scope = hourlyBillingScope(access);
    const [cards, monthlyDraft, monthlyAutoInvoice] = await Promise.all([
      getHourlyDashboardCards(scope),
      getMonthlyDraftSetting(scope),
      getMonthlyAutoInvoiceSetting(scope),
    ]);
    return NextResponse.json({
      cards,
      monthlyDraft,
      monthlyAutoInvoice,
      supported: access.space.clientScope !== "NONE",
    });
  } catch (error) {
    return handleApiError(error);
  }
}
