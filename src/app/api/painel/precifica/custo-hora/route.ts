/**
 * GET /api/painel/precifica/custo-hora — custo operacional mensal e custo-base
 * por hora (motor §6). Admin-only. Ver lib/precifica/repository.
 */

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { computeCostPerHour } from "@/lib/precifica/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const cost = await computeCostPerHour();
    return NextResponse.json({ cost });
  } catch (error) {
    return handleApiError(error);
  }
}
