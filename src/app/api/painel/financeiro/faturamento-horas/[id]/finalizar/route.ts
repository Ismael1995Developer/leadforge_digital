import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import {
  actorOf,
  finalizeBillingRun,
  hourlyBillingScope,
} from "@backend/lib/faturamento-horas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST — congela o fechamento (DRAFT → FINALIZED). */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    const { id } = await params;
    const run = await finalizeBillingRun(
      hourlyBillingScope(access),
      id,
      actorOf(access),
    );
    return NextResponse.json({ run });
  } catch (error) {
    return handleApiError(error);
  }
}
