/** PATCH/DELETE de um atalho de mensagem rápida (admin). */

import { type NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  deleteQuickReply,
  updateQuickReply,
} from "@backend/lib/whatsapp/quick-replies/repository";
import { updateQuickReplySchema } from "@backend/lib/whatsapp/quick-replies/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const { id } = await params;
    const parsed = updateQuickReplySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    return NextResponse.json({
      quickReply: await updateQuickReply(id, parsed.data),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const { id } = await params;
    await deleteQuickReply(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
