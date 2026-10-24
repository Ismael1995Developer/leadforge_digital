import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getDeal, getDealTimeline } from "@backend/lib/crm/repository";
import { DEAL_STAGE_LABELS } from "@backend/lib/crm/types";
import { suggestNextAction } from "@backend/lib/crm/ai/suggestion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Precisa ser >= OLLAMA_TIMEOUT_MS (default 90s, ver lib/crm/ai/suggestion.ts)
// + margem — do contrário a plataforma mata a função antes do AbortController
// interno disparar. Se o hosting tiver um teto de maxDuration menor que este
// valor (ex.: plano sem Fluid Compute na Vercel), reduza OLLAMA_TIMEOUT_MS
// para ficar abaixo do teto real, em vez de só mudar este número.
export const maxDuration = 100;

type Params = { params: Promise<{ id: string }> };

/** POST /api/painel/crm/[id]/sugestao — sugestão de próxima ação via Ollama local. */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const deal = await getDeal(id);
    if (!deal) throw new NotFoundError("Negócio não encontrado");

    const timeline = await getDealTimeline(id);
    const daysInStage = Math.floor(
      (Date.now() - new Date(deal.updatedAt).getTime()) / 86_400_000,
    );

    const result = await suggestNextAction({
      title: deal.title,
      stageName: deal.stageName ?? DEAL_STAGE_LABELS[deal.stage],
      temperature: deal.temperature,
      daysInStage,
      clientName: deal.clientName,
      objectionName: deal.objectionName,
      recentEvents: timeline.slice(0, 5).map((e) => e.message),
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
