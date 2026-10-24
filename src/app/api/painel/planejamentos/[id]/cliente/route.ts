/**
 * PATCH /api/painel/planejamentos/:id/cliente — troca ou remove o cliente
 * do projeto (Rodada 3): `{ clientId: string | null }`. `null` marca o
 * projeto como interno. O cliente informado precisa pertencer ao mesmo
 * tenant/espaço do projeto — validado no service, nunca só aqui.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { updateProjectPlanClientSchema } from "@backend/lib/planejamentos/validation";
import { updateProjectPlanClient } from "@backend/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = updateProjectPlanClientSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const client = await updateProjectPlanClient(
      id,
      parsed.data.clientId,
      me.id,
    );
    return NextResponse.json({ client });
  } catch (error) {
    return handleApiError(error);
  }
}
