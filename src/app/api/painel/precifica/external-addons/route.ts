import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  createExternalAddon,
  listExternalAddons,
} from "@backend/lib/external-addons/repository";
import { createExternalAddonSchema } from "@backend/lib/external-addons/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireTenantAdmin();
    return NextResponse.json({ addons: await listExternalAddons() });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const parsed = createExternalAddonSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados invalidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const addon = await createExternalAddon(parsed.data);
    return NextResponse.json({ addon }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
