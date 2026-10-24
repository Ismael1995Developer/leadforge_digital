import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { deleteSalesGoal } from "@backend/lib/comercial/metas";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** DELETE — remove a meta (admin). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const { id } = await params;
    await deleteSalesGoal(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
