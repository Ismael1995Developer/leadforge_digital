/**
 * POST /api/painel/clientes/[id]/calendario/planejamento/gerar — roda a
 * geração por IA (submit da Etapa 6 do wizard). Sem ANTHROPIC_API_KEY
 * responde 503. NUNCA grava — devolve o rascunho pra pré-visualização.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import {
  handleApiError,
  NotFoundError,
  ServiceUnavailableError,
} from "@backend/lib/api";
import { getClient } from "@backend/lib/clientes/repository";
import {
  aiConfigured,
  generateEditorialPlanDraft,
} from "@backend/lib/planejamento-editorial/ai";
import { wizardAnswersSchema } from "@backend/lib/planejamento-editorial/validation";
import { getTenantAiPolicy } from "@backend/lib/ai/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;

    const aiPolicy = await getTenantAiPolicy();
    if (!aiPolicy.enabled || !aiConfigured()) {
      throw new ServiceUnavailableError(
        "Geração por IA indisponível: configure a ANTHROPIC_API_KEY.",
      );
    }

    const parsed = wizardAnswersSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const client = await getClient(id);
    if (!client) throw new NotFoundError("Cliente não encontrado");

    const { periodo, estrategia, pilares, datasSazonais, preferencias } =
      parsed.data;
    const draft = await generateEditorialPlanDraft({
      clientName: client.companyName,
      segment: client.segment,
      city: client.city,
      state: client.state,
      quotas: periodo.quotas,
      estrategia,
      pilares,
      datasSazonais,
      preferencias,
    });

    return NextResponse.json({ draft });
  } catch (error) {
    return handleApiError(error);
  }
}
