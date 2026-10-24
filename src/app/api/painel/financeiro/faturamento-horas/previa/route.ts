import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import {
  hourlyBillingScope,
  previewBillingRun,
} from "@backend/lib/faturamento-horas/repository";
import { billingRunInputSchema } from "@backend/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/painel/financeiro/faturamento-horas/previa — calcula sem gravar. */
export async function POST(req: NextRequest) {
  try {
    const access = await requireFinance("read");
    const input = billingRunInputSchema.parse(await req.json());
    const preview = await previewBillingRun(hourlyBillingScope(access), input);
    return NextResponse.json({ preview });
  } catch (error) {
    return handleApiError(error);
  }
}
