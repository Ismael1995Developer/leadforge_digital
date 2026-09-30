import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  actorOf,
  hourlyBillingScope,
  recalculateBillingRun,
} from "@/lib/faturamento-horas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST — refaz a coleta de um fechamento DRAFT. */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    const { id } = await params;
    const run = await recalculateBillingRun(
      hourlyBillingScope(access),
      id,
      actorOf(access),
    );
    return NextResponse.json({ run });
  } catch (error) {
    return handleApiError(error);
  }
}
