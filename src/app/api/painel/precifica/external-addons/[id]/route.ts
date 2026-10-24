import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { updateExternalAddon } from "@backend/lib/external-addons/repository";
import { updateExternalAddonSchema } from "@backend/lib/external-addons/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const { id } = await params;
    const parsed = updateExternalAddonSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados invalidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    return NextResponse.json({
      addon: await updateExternalAddon(id, parsed.data),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
