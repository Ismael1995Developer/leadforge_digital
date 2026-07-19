/**
 * PUT/DELETE /api/painel/precifica/formas-pagamento/[id] — editar/excluir forma
 * de pagamento (soft delete). Admin-only. Ver lib/precifica.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  updatePaymentMethod,
  deletePaymentMethod,
} from "@/lib/precifica/repository";
import { updatePaymentMethodSchema } from "@/lib/precifica/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    const body = await req.json();
    const parsed = updatePaymentMethodSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const method = await updatePaymentMethod(id, parsed.data);
    return NextResponse.json({ method });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    await deletePaymentMethod(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
