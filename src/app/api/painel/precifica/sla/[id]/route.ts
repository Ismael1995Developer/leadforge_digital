/**
 * PUT/DELETE /api/painel/precifica/sla/[id] — editar/excluir perfil de SLA
 * (soft delete). Admin-only.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  updateSlaProfile,
  deleteSlaProfile,
  slaProfileSchema,
} from "@backend/lib/precifica/catalogo";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const { id } = await params;
    const body = await req.json();
    const parsed = slaProfileSchema.partial().safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const profile = await updateSlaProfile(id, parsed.data);
    return NextResponse.json({ profile });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireTenantAdmin();
    const { id } = await params;
    await deleteSlaProfile(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
