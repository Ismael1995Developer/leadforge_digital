import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  getBillingRun,
  hourlyBillingScope,
} from "@/lib/faturamento-horas/repository";
import { loadBillingRunFinance } from "@/lib/faturamento-horas/statement-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/painel/financeiro/faturamento-horas/[id] — fechamento com linhas
 * e a situação financeira (faturado / a receber / recebido; custo e margem
 * só para quem vê dado sensível).
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("read");
    const { id } = await params;
    const scope = hourlyBillingScope(access);
    const run = await getBillingRun(scope, id);
    const finance = await loadBillingRunFinance(scope, run);
    return NextResponse.json({ run, finance });
  } catch (error) {
    return handleApiError(error);
  }
}
