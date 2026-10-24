/**
 * POST /api/painel/clientes/[id]/bolten/link — vincula (ou troca) o projeto
 * Bolten do cliente. O projectId só é gravado depois de conferido na lista
 * real da Bolten. Admin.
 *
 * DELETE — remove o vínculo só na LeadForge (soft delete). Não chama a Bolten.
 * Admin.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  linkBoltenProject,
  unlinkBoltenProject,
} from "@backend/lib/integracoes/bolten-link";
import { boltenLinkSchema } from "@backend/lib/integracoes/validation";
import { boltenScope } from "../scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    const parsed = boltenLinkSchema.safeParse(
      await request.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Selecione um projeto Bolten.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const bolten = await linkBoltenProject(
      await boltenScope(id),
      parsed.data.projectId,
      user.id,
    );
    return NextResponse.json({ bolten });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    await unlinkBoltenProject(await boltenScope(id), user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
