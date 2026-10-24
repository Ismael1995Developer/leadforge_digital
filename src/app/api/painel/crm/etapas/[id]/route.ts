import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  updateStage,
  deleteStage,
} from "@backend/lib/crm/pipelines/repository";
import { updateStageSchema } from "@backend/lib/crm/pipelines/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** PATCH — renomear, recolorir, marcar inicial, ativar/desativar (admin). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const { id } = await params;
    const parsed = updateStageSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const stage = await updateStage(tenantId, space, id, parsed.data);
    return NextResponse.json({ stage });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE — só apaga etapa sem negócios (admin). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const { id } = await params;
    await deleteStage(tenantId, space, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
