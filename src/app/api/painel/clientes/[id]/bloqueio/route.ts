import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { setClientBillingBlock } from "@backend/lib/cobranca";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({ blocked: z.boolean() });

/**
 * POST /api/painel/clientes/[id]/bloqueio — bloqueia/desbloqueia manualmente um
 * cliente por inadimplência (override do painel; o cron faz o automático).
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const { blocked } = schema.parse(await req.json());
    await setClientBillingBlock(id, blocked);
    return NextResponse.json({ ok: true, blocked });
  } catch (error) {
    return handleApiError(error);
  }
}
