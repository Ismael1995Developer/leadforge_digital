/**
 * POST /api/painel/crm/[id]/necessidades — extrai as necessidades (áreas
 * técnicas + orçamento) da submissão de onboarding vinculada ao negócio e
 * persiste no Deal (§12). Regenerável a qualquer momento.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { extractAndSaveNeeds } from "@backend/lib/crm/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const deal = await extractAndSaveNeeds(id);
    return NextResponse.json({ deal });
  } catch (error) {
    return handleApiError(error);
  }
}
