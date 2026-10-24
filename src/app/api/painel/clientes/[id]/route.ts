import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  getClient,
  updateClient,
  softDeleteClient,
} from "@backend/lib/clientes/repository";
import { updateClientSchema } from "@backend/lib/clientes/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/clientes/[id] — detalhe do cliente. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;

    const client = await getClient(id);
    if (!client) throw new NotFoundError("Cliente não encontrado");

    return NextResponse.json({ client });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PATCH /api/painel/clientes/[id] — atualiza o cliente. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();

    const parsed = updateClientSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const client = await updateClient(id, parsed.data);
    return NextResponse.json({ client });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE /api/painel/clientes/[id] — soft delete. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;

    await softDeleteClient(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
