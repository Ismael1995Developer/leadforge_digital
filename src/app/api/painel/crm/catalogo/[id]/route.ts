import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  updateCatalogItem,
  deleteCatalogItem,
} from "@backend/lib/crm/catalog/repository";
import { updateCatalogItemSchema } from "@backend/lib/crm/catalog/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** PATCH — editar nome/cor/descrição/ordem/ativo (admin). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const { id } = await params;
    const parsed = updateCatalogItemSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const item = await updateCatalogItem(tenantId, space, id, parsed.data);
    return NextResponse.json({ item });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE — apaga o item (bloqueado se objeção/motivo de perda estiver em uso). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const { id } = await params;
    await deleteCatalogItem(tenantId, space, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
