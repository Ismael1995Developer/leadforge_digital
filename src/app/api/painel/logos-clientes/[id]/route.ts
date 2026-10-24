import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  updateClientLogo,
  deleteClientLogo,
} from "@backend/lib/clientLogos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  nome: z.string().trim().min(1).max(120).optional(),
  active: z.boolean().optional(),
});

/** PATCH /api/painel/logos-clientes/[id] — atualiza nome e/ou ativo. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const logo = await updateClientLogo(id, parsed.data);
    return NextResponse.json({ logo });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE /api/painel/logos-clientes/[id] — remove o logo (arquivo + registro). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await deleteClientLogo(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
