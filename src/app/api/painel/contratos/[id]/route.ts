import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  getContract,
  updateContract,
  softDeleteContract,
} from "@backend/lib/contratos/repository";
import { updateContractSchema } from "@backend/lib/contratos/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const contract = await getContract(id);
    if (!contract) throw new NotFoundError("Contrato não encontrado");
    return NextResponse.json({ contract });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const body = await req.json();
    const parsed = updateContractSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const contract = await updateContract(id, parsed.data, user.id);
    return NextResponse.json({ contract });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await softDeleteContract(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
