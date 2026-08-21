import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { setBillableRate } from "@/lib/jornada/finance/repository";
import { setBillableRateSchema } from "@/lib/jornada/finance/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/painel/jornada/financeiro/faturavel — define o valor
 * faturável/hora vigente de um escopo (Task, Contract, Client ou
 * User+Space). Admin apenas. O Zod (setBillableRateSchema) já exige
 * server-side que exatamente o campo do escopo escolhido esteja presente.
 */
export async function POST(req: NextRequest) {
  try {
    const me = await requireAdmin();
    const body = await req.json();
    const parsed = setBillableRateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const space = await getActiveSpaceId();
    const rate = await setBillableRate({ ...parsed.data, space }, me.id);
    return NextResponse.json({ rate });
  } catch (error) {
    return handleApiError(error);
  }
}
