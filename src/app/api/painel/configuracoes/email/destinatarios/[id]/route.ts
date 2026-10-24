/**
 * PATCH /api/painel/configuracoes/email/destinatarios/[id]
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { updateEmailCopyRecipient } from "@backend/lib/email/copy-recipients";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  email: z.string().min(3).max(254).optional(),
  active: z.boolean().optional(),
  eventKeys: z.array(z.string()).max(40).optional(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { tenantId } = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const { id } = await params;
    const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }
    const row = await updateEmailCopyRecipient(
      tenantId,
      space,
      id,
      parsed.data,
    );
    return NextResponse.json(row);
  } catch (error) {
    return handleApiError(error);
  }
}
