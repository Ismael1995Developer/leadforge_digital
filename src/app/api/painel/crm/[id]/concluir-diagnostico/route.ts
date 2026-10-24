/**
 * POST /api/painel/crm/[id]/concluir-diagnostico — ação server-controlled
 * (PR 5, §7): move o negócio de Diagnóstico pra Qualificação, só se o
 * Diagnóstico comercial estiver 11/11. Nunca via DnD/stageId cru.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { concludeDiagnosis } from "@backend/lib/crm/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const result = await concludeDiagnosis(id, user.id);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
