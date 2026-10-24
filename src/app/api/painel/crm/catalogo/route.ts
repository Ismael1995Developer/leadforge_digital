import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  listCatalogItems,
  createCatalogItem,
} from "@backend/lib/crm/catalog/repository";
import { createCatalogItemSchema } from "@backend/lib/crm/catalog/validation";
import {
  CRM_CATALOG_KINDS,
  type CrmCatalogKind,
} from "@backend/lib/crm/catalog/types";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/crm/catalogo?kind=TAG|OBJECTION|LOSS_REASON */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const kindParam = req.nextUrl.searchParams.get("kind");
    if (!CRM_CATALOG_KINDS.includes(kindParam as CrmCatalogKind)) {
      return NextResponse.json(
        { error: "Informe kind=TAG|OBJECTION|LOSS_REASON." },
        { status: 400 },
      );
    }
    const includeInactive =
      req.nextUrl.searchParams.get("includeInactive") === "1";
    const items = await listCatalogItems(
      tenantId,
      space,
      kindParam as CrmCatalogKind,
      {
        includeInactive,
      },
    );
    return NextResponse.json({ items });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST — cria um item de catálogo (admin). */
export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const tenantId = await getCurrentTenantId();
    const parsed = createCatalogItemSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const item = await createCatalogItem(tenantId, space, parsed.data);
    return NextResponse.json({ item }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
