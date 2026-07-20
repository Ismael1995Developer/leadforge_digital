/**
 * GET /api/painel/precifica/dashboard — indicadores de precificação (§27) e
 * rentabilidade real (Fase 5, tela 1). requireAuth. Ver lib/precifica/dashboard.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getPricingDashboard } from "@/lib/precifica/dashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    const dashboard = await getPricingDashboard();
    return NextResponse.json({ dashboard });
  } catch (error) {
    return handleApiError(error);
  }
}
