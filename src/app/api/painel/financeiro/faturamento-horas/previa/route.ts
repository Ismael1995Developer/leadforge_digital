import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  hourlyBillingScope,
  previewBillingRun,
} from "@/lib/faturamento-horas/repository";
import { billingRunInputSchema } from "@/lib/faturamento-horas/validation";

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
