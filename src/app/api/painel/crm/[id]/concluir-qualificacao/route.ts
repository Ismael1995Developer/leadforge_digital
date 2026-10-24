/**
 * POST /api/painel/crm/[id]/concluir-qualificacao — ação server-controlled
 * (PR 5, §8): move o negócio de Qualificação pra Negociação, só se o Client
 * vinculado estiver qualificado. Nunca via DnD/stageId cru.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { concludeQualification } from "@backend/lib/crm/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const result = await concludeQualification(id, user.id);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
