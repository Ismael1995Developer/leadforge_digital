import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getPersonalFinanceDashboard } from "@/lib/financeiro/dashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/dashboard/financeiro — visão financeira do Dashboard (espaço Particular). */
export async function GET() {
  try {
    await requireAuth();
    const data = await getPersonalFinanceDashboard();
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}
