import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import {
  actorOf,
  hourlyBillingScope,
} from "@backend/lib/faturamento-horas/repository";
import { setTaskAdditionalBilling } from "@backend/lib/faturamento-horas/billing-model";
import { taskAdditionalBillingSchema } from "@backend/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; taskId: string }> };

/** PATCH { authorized } — tarefa adicional cobrável em projeto HYBRID. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    const { id, taskId } = await params;
    const { authorized } = taskAdditionalBillingSchema.parse(await req.json());
    const task = await setTaskAdditionalBilling(
      hourlyBillingScope(access),
      actorOf(access),
      id,
      taskId,
      authorized,
    );
    return NextResponse.json({ task });
  } catch (error) {
    return handleApiError(error);
  }
}
