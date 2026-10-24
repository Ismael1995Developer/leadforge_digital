import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  listSalesGoals,
  upsertSalesGoal,
  salesGoalSchema,
} from "@backend/lib/comercial/metas";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/crm/metas?period=YYYY-MM (admin — define metas do time). */
export async function GET(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const period = req.nextUrl.searchParams.get("period");
    if (!period || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      return NextResponse.json(
        { error: "Informe period=AAAA-MM." },
        { status: 400 },
      );
    }
    const goals = await listSalesGoals(period);
    return NextResponse.json({ goals });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST — cria ou atualiza a meta do período (admin). */
export async function POST(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const parsed = salesGoalSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const goal = await upsertSalesGoal(parsed.data, access.user.id);
    return NextResponse.json({ goal }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
