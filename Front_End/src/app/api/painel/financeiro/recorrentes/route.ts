import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { generateRecurringInvoices } from "@backend/lib/financeiro/repository";
import { requireFinance } from "@backend/lib/financeiro/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/painel/financeiro/recorrentes
 * Gera a próxima ocorrência das cobranças recorrentes cujo ciclo chegou.
 * Idempotente no mês. (Pode ser automatizado por cron/N8N no futuro.)
 */
export async function POST() {
  try {
    const access = await requireFinance("write");
    const created = await generateRecurringInvoices(access.user.id);
    return NextResponse.json({ created });
  } catch (error) {
    return handleApiError(error);
  }
}
