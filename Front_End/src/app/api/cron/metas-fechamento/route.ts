/**
 * POST /api/cron/metas-fechamento — fecha meses de meta já terminados
 * (GOALS.7): grava `requiredTarget`, `realizedAtClose` e `closedAt` em cada
 * GoalMonth pendente. Idempotente. Mesma proteção dos demais crons
 * (`x-cron-secret` = CRON_SECRET; 503 sem o segredo). Acionar pelo N8N no
 * início do mês (ex.: dia 1, 05:00 no fuso da empresa).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { closePendingGoalMonths } from "@backend/lib/goals/close";
import { isGoalsAvailableIn } from "@backend/lib/goals/catalog";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";
import { SPACE_IDS, getSpace } from "@backend/lib/spaces/config";
import { getTicketCalendar } from "@backend/lib/tickets/calendar-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        {
          error: "Fechamento de metas desativado: CRON_SECRET não configurado.",
        },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const tenantId = systemFinanceTenantId();
    const calendar = await getTicketCalendar();
    const results = [];
    for (const space of SPACE_IDS) {
      if (!isGoalsAvailableIn(getSpace(space))) continue;
      results.push(
        await closePendingGoalMonths({ tenantId, space }, { calendar }),
      );
    }
    return NextResponse.json({ ok: true, results });
  } catch (error) {
    return handleApiError(error);
  }
}
