import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  getTeamRole,
  updateTeamRole,
  softDeleteTeamRole,
  updateTeamRoleSchema,
} from "@backend/lib/tarefas/papeis";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    await requireAuth();
    const { id } = await ctx.params;
    const role = await getTeamRole(id);
    if (!role) {
      return NextResponse.json(
        { error: "Função não encontrada" },
        { status: 404 },
      );
    }
    return NextResponse.json({ role });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    await requireTenantAdmin();
    const { id } = await ctx.params;
    const body = await req.json();
    const parsed = updateTeamRoleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const role = await updateTeamRole(id, parsed.data);
    return NextResponse.json({ role });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    await requireTenantAdmin();
    const { id } = await ctx.params;
    await softDeleteTeamRole(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
