/**
 * GET/PUT /api/painel/precifica/settings — parâmetros de precificação do
 * espaço ativo (um registro por espaço). Admin-only (config financeira).
 * O PUT também recalcula os preços dos serviços do espaço na sequência —
 * mudou margem/horas/arredondamento, o catálogo sincroniza na hora (as
 * versões ficam no histórico; propostas/contratos emitidos não mudam).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  getPricingSettings,
  updatePricingSettings,
} from "@backend/lib/precifica/repository";
import { recalculateAllPrices } from "@backend/lib/precifica/versioning";
import { pricingSettingsSchema } from "@backend/lib/precifica/validation";
import { logError } from "@backend/lib/observability/logger";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireTenantAdmin();
    const settings = await getPricingSettings();
    return NextResponse.json({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const body = await req.json();
    const parsed = pricingSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const settings = await updatePricingSettings(parsed.data, access.user.id);
    // Sincroniza o catálogo com os novos parâmetros. Falha aqui não desfaz o
    // save (os parâmetros já valem); reporta zerado e o cron/próximo save
    // cobre. `recalculateAllPrices` já engole falha POR SERVIÇO (soma em
    // `errors`, resultado normal) — só a falha SISTÊMICA (a chamada inteira
    // rejeitar, ex.: banco fora do ar) cai aqui, e é ela que precisa ficar
    // visível na Observabilidade em vez de virar um {checked:0} indistinguível
    // de "nada pra recalcular".
    const recalc = await recalculateAllPrices().catch(async (err) => {
      try {
        await logError({
          scope: "financeiro",
          action: "price-recalculation",
          error: err,
          message:
            "Falha sistêmica ao recalcular preços após salvar parâmetros.",
          space: settings.space,
          metadata: { settingsId: settings.id },
        });
      } catch {
        // logError não deveria lançar — se lançar, não pode impedir o
        // fallback abaixo (os parâmetros já foram salvos com sucesso).
      }
      return { checked: 0, changed: 0, errors: 0 };
    });
    return NextResponse.json({ settings, recalc });
  } catch (error) {
    return handleApiError(error);
  }
}
