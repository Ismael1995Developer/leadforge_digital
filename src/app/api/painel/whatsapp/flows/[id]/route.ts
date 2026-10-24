/** PATCH/DELETE de um fluxo automático de WhatsApp (admin). */

import { type NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { deleteFlow, updateFlow } from "@backend/lib/whatsapp/flows/repository";
import { updateFlowSchema } from "@backend/lib/whatsapp/flows/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const { id } = await params;
    const parsed = updateFlowSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    return NextResponse.json({ flow: await updateFlow(id, parsed.data) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const { id } = await params;
    await deleteFlow(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
