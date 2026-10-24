import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { registerInCrm } from "@backend/lib/propostas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/painel/propostas/[id]/crm — cria um negócio no funil a partir da proposta. */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const result = await registerInCrm(id);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
