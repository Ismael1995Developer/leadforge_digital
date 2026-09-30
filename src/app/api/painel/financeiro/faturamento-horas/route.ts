import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import {
  actorOf,
  createBillingRun,
  hourlyBillingScope,
  listBillingRuns,
} from "@/lib/faturamento-horas/repository";
import {
  billingRunInputSchema,
  billingRunListSchema,
} from "@/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/financeiro/faturamento-horas — fechamentos do espaço. */
export async function GET(req: NextRequest) {
  try {
    const access = await requireFinance("read");
    const filters = billingRunListSchema.parse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    const runs = await listBillingRuns(hourlyBillingScope(access), filters);
    return NextResponse.json({ runs });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST — grava um fechamento DRAFT (manual) para um cliente e período. */
export async function POST(req: NextRequest) {
  try {
    const access = await requireFinance("write");
    const input = billingRunInputSchema.parse(await req.json());
    const run = await createBillingRun(
      hourlyBillingScope(access),
      input,
      actorOf(access),
    );
    return NextResponse.json({ run }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
