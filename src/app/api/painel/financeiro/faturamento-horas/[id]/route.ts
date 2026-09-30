import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  getBillingRun,
  hourlyBillingScope,
} from "@/lib/faturamento-horas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/financeiro/faturamento-horas/[id] — fechamento com linhas. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("read");
    const { id } = await params;
    const run = await getBillingRun(hourlyBillingScope(access), id);
    return NextResponse.json({ run });
  } catch (error) {
    return handleApiError(error);
  }
}
