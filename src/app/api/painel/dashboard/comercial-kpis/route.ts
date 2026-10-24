import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import {
  getCommercialDashboardKpis,
  resolveDashboardRange,
  type DashboardRangePreset,
} from "@backend/lib/dashboard/kpis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRESETS: DashboardRangePreset[] = [
  "today",
  "7d",
  "30d",
  "current_month",
  "previous_month",
  "custom",
];

/**
 * GET /api/painel/dashboard/comercial-kpis
 *   ?preset=today|7d|30d|current_month|previous_month|custom
 *   &start=&end= (obrigatórios só quando preset=custom, formato ISO)
 *   &assigneeId=&source=&pipelineId= (todos opcionais)
 */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const sp = req.nextUrl.searchParams;

    const presetParam = sp.get("preset") ?? "current_month";
    if (!PRESETS.includes(presetParam as DashboardRangePreset)) {
      throw new BadRequestError("Preset de período inválido.");
    }
    const preset = presetParam as DashboardRangePreset;

    let custom: { start: Date; end: Date } | undefined;
    if (preset === "custom") {
      const startStr = sp.get("start");
      const endStr = sp.get("end");
      if (!startStr || !endStr) {
        throw new BadRequestError("Range customizado exige start e end.");
      }
      const start = new Date(startStr);
      const end = new Date(endStr);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        throw new BadRequestError("Datas inválidas.");
      }
      custom = { start, end };
    }

    const range = resolveDashboardRange(preset, custom);
    const kpis = await getCommercialDashboardKpis({
      range,
      assigneeId: sp.get("assigneeId") ?? undefined,
      source: sp.get("source") ?? undefined,
      pipelineId: sp.get("pipelineId") ?? undefined,
    });
    return NextResponse.json({ kpis });
  } catch (error) {
    return handleApiError(error);
  }
}
