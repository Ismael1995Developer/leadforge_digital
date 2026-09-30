import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  actorOf,
  hourlyBillingScope,
  setMonthlyDraftSetting,
} from "@/lib/faturamento-horas/repository";
import { monthlyDraftSettingSchema } from "@/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PUT { enabled } — liga/desliga o rascunho mensal automático do espaço. */
export async function PUT(req: NextRequest) {
  try {
    const access = await requireFinance("write");
    const { enabled } = monthlyDraftSettingSchema.parse(await req.json());
    const monthlyDraft = await setMonthlyDraftSetting(
      hourlyBillingScope(access),
      actorOf(access),
      enabled,
    );
    return NextResponse.json({ monthlyDraft });
  } catch (error) {
    return handleApiError(error);
  }
}
