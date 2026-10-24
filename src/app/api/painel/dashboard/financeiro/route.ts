import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getPersonalFinanceDashboard } from "@backend/lib/financeiro/dashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/dashboard/financeiro — visão financeira do Dashboard (espaço Particular). */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const monthParam = searchParams.get("month");
    const month =
      monthParam && /^(0[1-9]|1[0-2])$/.test(monthParam)
        ? monthParam
        : undefined;
    const yearParam = searchParams.get("year");
    const year = yearParam && /^\d{4}$/.test(yearParam) ? yearParam : undefined;

    const data = await getPersonalFinanceDashboard({ month, year });
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}
