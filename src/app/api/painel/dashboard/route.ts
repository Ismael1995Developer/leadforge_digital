import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getDashboardKpis } from "@/lib/dashboard/kpis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/dashboard — KPIs e distribuições (clientes + tarefas). */
export async function GET() {
  try {
    await requireAuth();
    const data = await getDashboardKpis();
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}
