/**
 * POST /api/painel/precifica/combos-ia — sugere combos por IA (Fase 6). Puxa os
 * serviços ativos do espaço, envia ao Claude e devolve sugestões (não persiste).
 * Sem ANTHROPIC_API_KEY responde 503. Ver lib/precifica/combo-ai.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, ServiceUnavailableError } from "@backend/lib/api";
import { z } from "zod";
import { listServices } from "@backend/lib/comercial/repository";
import { aiConfigured, generateCombos } from "@backend/lib/precifica/combo-ai";
import { getTenantAiPolicy } from "@backend/lib/ai/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  segment: z.string().trim().min(2, "Informe o segmento").max(120),
  audience: z.string().trim().max(200).optional(),
  level: z.enum(["entrada", "intermediario", "completo"]).optional(),
  count: z.number().int().min(1).max(6).optional(),
});

export async function POST(req: NextRequest) {
  try {
    await requireAuth();
    const aiPolicy = await getTenantAiPolicy();
    if (!aiPolicy.enabled || !aiConfigured()) {
      throw new ServiceUnavailableError(
        "Geração por IA indisponível. Configure ANTHROPIC_API_KEY.",
      );
    }
    const body = await req.json();
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const services = await listServices({ active: true });
    const suggestions = await generateCombos({
      segment: parsed.data.segment,
      audience: parsed.data.audience,
      level: parsed.data.level,
      count: parsed.data.count,
      services: services.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
      })),
    });
    return NextResponse.json({ suggestions });
  } catch (error) {
    return handleApiError(error);
  }
}
