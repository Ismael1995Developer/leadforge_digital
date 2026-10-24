import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  getClause,
  updateClause,
  softDeleteClause,
} from "@backend/lib/contratos/clause-repository";
import { updateClauseSchema } from "@backend/lib/contratos/clause-validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    await requireAuth();
    const { id } = await ctx.params;
    const clause = await getClause(id);
    if (!clause) {
      return NextResponse.json(
        { error: "Cláusula não encontrada" },
        { status: 404 },
      );
    }
    return NextResponse.json({ clause });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    await requireTenantAdmin();
    const { id } = await ctx.params;
    const body = await req.json();
    const parsed = updateClauseSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const clause = await updateClause(id, parsed.data);
    return NextResponse.json({ clause });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    await requireTenantAdmin();
    const { id } = await ctx.params;
    await softDeleteClause(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
