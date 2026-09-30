import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import { hourlyBillingScope } from "@/lib/faturamento-horas/repository";
import { listProjectBilling } from "@/lib/faturamento-horas/billing-model";
import { projectBillingListSchema } from "@/lib/faturamento-horas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?clientId= — projetos do cliente com a modalidade de cobrança. */
export async function GET(req: NextRequest) {
  try {
    const access = await requireFinance("read");
    const { clientId } = projectBillingListSchema.parse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    const projects = await listProjectBilling(
      hourlyBillingScope(access),
      clientId,
    );
    return NextResponse.json({ projects });
  } catch (error) {
    return handleApiError(error);
  }
}
