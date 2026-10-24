/**
 * POST /api/cron/precos-recalculo — recalcula o preço de todos os serviços
 * ativos que usam o motor (horas padrão ou componentes), gravando nova versão
 * (§8-9) quando o preço mudar. Não afeta propostas/contratos já emitidos
 * (congelam seu próprio snapshot). Protegido por CRON_SECRET (mesmo padrão de
 * /api/cron/financeiro-recorrentes). Acionar pelo N8N (mensal, ou quando o
 * custo/hora variar).
 *
 * Sem CRON_SECRET configurado o endpoint fica desligado (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { recalculateAllPrices } from "@backend/lib/precifica/versioning";
import { systemPricingTenantId } from "@backend/lib/precifica/tenant";
import { SPACE_IDS } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Itera todos os serviços; cada um roda a simulação completa.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        {
          error: "Recálculo de preços desativado: CRON_SECRET não configurado.",
        },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    // Cada espaço é um sistema independente (parâmetros/custo próprios) —
    // recalcula um a um com o contexto certo. "particular" é finanças
    // pessoais, não tem catálogo de serviços.
    const total = { checked: 0, changed: 0, errors: 0 };
    const bySpace: Record<
      string,
      { checked: number; changed: number; errors: number }
    > = {};
    for (const space of SPACE_IDS.filter((s) => s !== "particular")) {
      const r = await recalculateAllPrices(
        space,
        // Sem sessão: o tenant do sistema entra pelo nome, para o padrão
        // ser uma decisão visível aqui e não uma constante escondida lá.
        systemPricingTenantId(),
      );
      bySpace[space] = r;
      total.checked += r.checked;
      total.changed += r.changed;
      total.errors += r.errors;
    }
    return NextResponse.json({ ok: true, ...total, bySpace });
  } catch (error) {
    return handleApiError(error);
  }
}
