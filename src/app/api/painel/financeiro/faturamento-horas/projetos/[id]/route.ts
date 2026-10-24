import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireFinance } from "@backend/lib/financeiro/authz";
import {
  actorOf,
  hourlyBillingScope,
} from "@backend/lib/faturamento-horas/repository";
import { setProjectBillingModel } from "@backend/lib/faturamento-horas/billing-model";
import { projectBillingModelSchema } from "@backend/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** PATCH { billingModel } — define como o projeto é cobrado. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("write");
    const { id } = await params;
    const { billingModel } = projectBillingModelSchema.parse(await req.json());
    const project = await setProjectBillingModel(
      hourlyBillingScope(access),
      actorOf(access),
      id,
      billingModel,
    );
    return NextResponse.json({ project });
  } catch (error) {
    return handleApiError(error);
  }
}
