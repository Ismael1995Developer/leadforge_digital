/**
 * POST /api/painel/campanhas/[id]/ciclo — transições do ciclo de vida da
 * campanha paga gerenciada por automação (Fase 2). Body: { action }:
 * - "submeter": envia ao N8N criar a campanha (sempre pausada) → PENDING_APPROVAL
 * - "aprovar": aprova e ativa (ativação manual) → ACTIVE
 * - "pausar": pausa a campanha ativa → PAUSED
 * Retorna { triggered, campaign }. triggered = 0 → sem automação configurada.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, BadRequestError } from "@backend/lib/api";
import {
  submitCampaign,
  approveCampaign,
  pauseCampaign,
} from "@backend/lib/campanhas/lifecycle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));

    switch (body?.action) {
      case "submeter":
        return NextResponse.json(await submitCampaign(id));
      case "aprovar":
        return NextResponse.json(await approveCampaign(id, user.id));
      case "pausar":
        return NextResponse.json(await pauseCampaign(id));
      default:
        throw new BadRequestError(
          "Ação inválida. Use submeter, aprovar ou pausar.",
        );
    }
  } catch (error) {
    return handleApiError(error);
  }
}
