import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import {
  actorOf,
  getDefaultHourlyRates,
  getMonthlyAutoInvoiceSetting,
  getMonthlyDraftSetting,
  hourlyBillingScope,
  setDefaultHourlyRates,
  setMonthlyCloseSetting,
} from "@backend/lib/faturamento-horas/repository";
import { hourlyBillingSettingsSchema } from "@backend/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — fechamento mensal automático (rascunho e lançamento) + Hora de
 * Projeto e Hora de Chamado do espaço.
 */
export async function GET() {
  try {
    const access = await requireFinance("read");
    const scope = hourlyBillingScope(access);
    const [monthlyDraft, monthlyAutoInvoice, rates] = await Promise.all([
      getMonthlyDraftSetting(scope),
      getMonthlyAutoInvoiceSetting(scope),
      getDefaultHourlyRates(scope),
    ]);
    return NextResponse.json({ monthlyDraft, monthlyAutoInvoice, ...rates });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * PUT { enabled?, autoInvoice?, projectHourlyRateCents?,
 * ticketHourlyRateCents? } — campo ausente não muda; `null` limpa um valor
 * padrão. Tenant e espaço vêm da sessão pelo guard.
 */
export async function PUT(req: NextRequest) {
  try {
    const access = await requireFinance("write");
    const input = hourlyBillingSettingsSchema.parse(await req.json());
    const scope = hourlyBillingScope(access);
    const actor = actorOf(access);
    if (input.enabled !== undefined || input.autoInvoice !== undefined) {
      await setMonthlyCloseSetting(scope, actor, {
        draft: input.enabled,
        autoInvoice: input.autoInvoice,
      });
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
    const [monthlyDraft, monthlyAutoInvoice, rates] = await Promise.all([
      getMonthlyDraftSetting(scope),
      getMonthlyAutoInvoiceSetting(scope),
      getDefaultHourlyRates(scope),
    ]);
    return NextResponse.json({ monthlyDraft, monthlyAutoInvoice, ...rates });
  } catch (error) {
    return handleApiError(error);
  }
}
