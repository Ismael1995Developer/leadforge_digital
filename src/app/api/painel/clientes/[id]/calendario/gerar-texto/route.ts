/**
 * POST /api/painel/clientes/[id]/calendario/gerar-texto — gera a legenda de um
 * post por IA (Anthropic), reaproveitando o padrão do Gerador de Bio IA. Sem
 * ANTHROPIC_API_KEY responde 503 (a UI cai pro modo manual). Body:
 * { network, postType?, funnel?, briefing }.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getClient } from "@backend/lib/clientes/repository";
import {
  aiConfigured,
  generatePostText,
} from "@backend/lib/calendario-editorial/ai";
import { getTenantAiPolicy } from "@backend/lib/ai/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  network: z.string().min(1, "Selecione a rede social."),
  postType: z.string().max(120).optional(),
  funnel: z.string().max(20).optional(),
  briefing: z
    .string()
    .trim()
    .min(3, "Descreva o que o post precisa comunicar.")
    .max(2000),
});

export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;

    const aiPolicy = await getTenantAiPolicy();
    if (!aiPolicy.enabled || !aiConfigured()) {
      return NextResponse.json(
        {
          error:
            "Geração por IA indisponível: configure a ANTHROPIC_API_KEY. Escreva o texto manualmente.",
        },
        { status: 503 },
      );
    }

    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const client = await getClient(id);
    if (!client) throw new NotFoundError("Cliente não encontrado");

    const result = await generatePostText({
      companyName: client.companyName,
      segment: client.segment,
      network: parsed.data.network,
      postType: parsed.data.postType,
      funnel: parsed.data.funnel,
      briefing: parsed.data.briefing,
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
