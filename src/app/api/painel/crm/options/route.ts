import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listDealOptions } from "@backend/lib/crm/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/crm/options — lista LEVE e limitada de negócios (id,
 * title, clientId), pra selects com busca (PR10 — StartMeetingModal) que
 * não podem carregar o board inteiro (`GET /api/painel/crm`). Rota
 * separada, somente leitura, em vez de sobrecarregar a rota do board com
 * mais um modo — aqui o formato de resposta já é bem diferente (lista
 * plana, não colunas por etapa).
 */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const deals = await listDealOptions(q);
    return NextResponse.json({ deals });
  } catch (error) {
    return handleApiError(error);
  }
}
