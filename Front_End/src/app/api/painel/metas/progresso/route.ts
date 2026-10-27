import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireGoalsViewer } from "@backend/lib/goals/access";
import { getGoalsOverview } from "@backend/lib/goals/overview";
import { getTicketCalendar } from "@backend/lib/tickets/calendar-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — progresso do mês de TODAS as metas ativas do espaço no ano corrente,
 * numa requisição (Dashboard e Meu Dia). Sem parâmetros: tenant, espaço, ano e
 * métricas vêm do servidor. Métrica que a pessoa não pode ver (R$ e horas sem
 * Financeiro) fica de fora da lista. Só agregados. `canManage` só serve para a
 * tela oferecer o atalho "Definir metas"; quem protege Configurações é a API
 * delas.
 */
export async function GET() {
  try {
    const { scope, canReadFinance, canManage } = await requireGoalsViewer();
    const calendar = await getTicketCalendar();
    const overview = await getGoalsOverview(scope, {
      calendar,
      viewer: { canReadFinance },
    });
    return NextResponse.json({ ...overview, canManage });
  } catch (error) {
    return handleApiError(error);
  }
}
