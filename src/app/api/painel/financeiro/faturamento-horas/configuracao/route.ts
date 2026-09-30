import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  actorOf,
  getDefaultHourlyRates,
  getMonthlyDraftSetting,
  hourlyBillingScope,
  setDefaultHourlyRates,
  setMonthlyDraftSetting,
} from "@/lib/faturamento-horas/repository";
import { hourlyBillingSettingsSchema } from "@/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET — rascunho mensal + Hora de Projeto e Hora de Chamado do espaço. */
export async function GET() {
  try {
    const access = await requireFinance("read");
    const scope = hourlyBillingScope(access);
    const [monthlyDraft, rates] = await Promise.all([
      getMonthlyDraftSetting(scope),
      getDefaultHourlyRates(scope),
    ]);
    return NextResponse.json({ monthlyDraft, ...rates });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * PUT { enabled?, projectHourlyRateCents?, ticketHourlyRateCents? } — campo
 * ausente não muda; `null` limpa um valor padrão. Tenant e espaço vêm da
 * sessão pelo guard.
 */
export async function PUT(req: NextRequest) {
  try {
    const access = await requireFinance("write");
    const input = hourlyBillingSettingsSchema.parse(await req.json());
    const scope = hourlyBillingScope(access);
    const actor = actorOf(access);
    if (input.enabled !== undefined) {
      await setMonthlyDraftSetting(scope, actor, input.enabled);
    }
    if (
      input.projectHourlyRateCents !== undefined ||
      input.ticketHourlyRateCents !== undefined
    ) {
      await setDefaultHourlyRates(scope, actor, {
        projectHourlyRateCents: input.projectHourlyRateCents,
        ticketHourlyRateCents: input.ticketHourlyRateCents,
      });
    }
    const [monthlyDraft, rates] = await Promise.all([
      getMonthlyDraftSetting(scope),
      getDefaultHourlyRates(scope),
    ]);
    return NextResponse.json({ monthlyDraft, ...rates });
  } catch (error) {
    return handleApiError(error);
  }
}
