import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { reorderClientLogos } from "@backend/lib/clientLogos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1).max(100),
});

/** POST /api/painel/logos-clientes/reordenar — grava sortOrder pela ordem de `ids`. */
export async function POST(req: NextRequest) {
  try {
    await requireAuth();
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    await reorderClientLogos(parsed.data.ids);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
