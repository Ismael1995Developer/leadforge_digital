import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { markPaid } from "@/lib/financeiro/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/painel/financeiro/[id]/pagar — marca o lançamento como pago. */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const invoice = await markPaid(id);
    return NextResponse.json({ invoice });
  } catch (error) {
    return handleApiError(error);
  }
}
