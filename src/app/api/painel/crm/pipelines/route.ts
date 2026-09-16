import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { listPipelines, createPipeline } from "@/lib/crm/pipelines/repository";
import { createPipelineSchema } from "@/lib/crm/pipelines/validation";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/crm/pipelines — pipelines do espaço ativo (+ etapas). */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const includeInactive =
      req.nextUrl.searchParams.get("includeInactive") === "1";
    const pipelines = await listPipelines(tenantId, space, { includeInactive });
    return NextResponse.json({ pipelines });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/crm/pipelines — cria um pipeline novo (admin). */
export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = createPipelineSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const pipeline = await createPipeline(tenantId, space, parsed.data);
    return NextResponse.json({ pipeline }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
