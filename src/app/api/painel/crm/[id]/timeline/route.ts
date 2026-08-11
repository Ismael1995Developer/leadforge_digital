import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError, NotFoundError } from "@/lib/api";
import { getDeal, getDealTimeline } from "@/lib/crm/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/crm/[id]/timeline — histórico do negócio (aba "Histórico"). */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const deal = await getDeal(id);
    if (!deal) throw new NotFoundError("Negócio não encontrado");
    const events = await getDealTimeline(id);
    return NextResponse.json({ events });
  } catch (error) {
    return handleApiError(error);
  }
}
