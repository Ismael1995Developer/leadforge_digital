import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  getPipeline,
  updatePipeline,
} from "@backend/lib/crm/pipelines/repository";
import { updatePipelineSchema } from "@backend/lib/crm/pipelines/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const { id } = await params;
    const pipeline = await getPipeline(tenantId, space, id);
    if (!pipeline) throw new NotFoundError("Pipeline não encontrado.");
    return NextResponse.json({ pipeline });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PATCH — renomear, reordenar, marcar padrão, ativar/arquivar (admin). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const { id } = await params;
    const parsed = updatePipelineSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const pipeline = await updatePipeline(tenantId, space, id, parsed.data);
    return NextResponse.json({ pipeline });
  } catch (error) {
    return handleApiError(error);
  }
}
