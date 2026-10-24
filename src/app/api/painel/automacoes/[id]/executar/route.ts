import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { triggerAutomation } from "@backend/lib/automacoes/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/painel/automacoes/[id]/executar — dispara o webhook do N8N. */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const result = await triggerAutomation(id);
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (error) {
    return handleApiError(error);
  }
}
