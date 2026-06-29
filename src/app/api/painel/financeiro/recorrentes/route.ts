import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { generateRecurringInvoices } from "@/lib/financeiro/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/painel/financeiro/recorrentes
 * Gera a próxima ocorrência das mensalidades recorrentes cujo ciclo chegou.
 * Idempotente no mês. (Pode ser automatizado por cron/N8N no futuro.)
 */
export async function POST() {
  try {
    const user = await requireAuth();
    const created = await generateRecurringInvoices(user.id);
    return NextResponse.json({ created });
  } catch (error) {
    return handleApiError(error);
  }
}
