import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  getAutomation,
  updateAutomation,
  softDeleteAutomation,
} from "@backend/lib/automacoes/repository";
import { updateAutomationSchema } from "@backend/lib/automacoes/validation";
import { maskAutomationForRole } from "@backend/lib/automacoes/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const automation = await getAutomation(id);
    if (!automation) throw new NotFoundError("Automação não encontrada");
    return NextResponse.json({
      automation: maskAutomationForRole(automation, user.role === "admin"),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const body = await req.json();
    const parsed = updateAutomationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const automation = await updateAutomation(id, parsed.data, user.role);
    return NextResponse.json({
      automation: maskAutomationForRole(automation, user.role === "admin"),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await softDeleteAutomation(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
