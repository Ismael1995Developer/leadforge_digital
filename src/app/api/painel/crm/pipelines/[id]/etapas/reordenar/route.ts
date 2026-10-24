import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { reorderStages } from "@backend/lib/crm/pipelines/repository";
import { reorderStagesSchema } from "@backend/lib/crm/pipelines/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** PATCH — reordena as etapas do pipeline (drag-and-drop na tela de config, admin). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const { id } = await params;
    const parsed = reorderStagesSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    await reorderStages(tenantId, space, id, parsed.data.stageIds);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
