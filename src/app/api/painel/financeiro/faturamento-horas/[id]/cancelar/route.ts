import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import {
  actorOf,
  cancelBillingRun,
  hourlyBillingScope,
} from "@backend/lib/faturamento-horas/repository";
import { cancelBillingRunSchema } from "@backend/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST — cancela um fechamento DRAFT/FINALIZED e libera as fontes. */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    const { id } = await params;
    const { reason } = cancelBillingRunSchema.parse(
      await req.json().catch(() => ({})),
    );
    const run = await cancelBillingRun(
      hourlyBillingScope(access),
      id,
      actorOf(access),
      reason,
    );
    return NextResponse.json({ run });
  } catch (error) {
    return handleApiError(error);
  }
}
