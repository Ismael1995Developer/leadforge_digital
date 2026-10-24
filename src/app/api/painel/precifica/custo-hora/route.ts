/**
 * GET /api/painel/precifica/custo-hora — custo operacional mensal e custo-base
 * por hora (motor §6). Admin-only. Ver lib/precifica/repository.
 */

import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { computeCostPerHour } from "@backend/lib/precifica/repository";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireTenantAdmin();
    const cost = await computeCostPerHour();
    return NextResponse.json({ cost });
  } catch (error) {
    return handleApiError(error);
  }
}
