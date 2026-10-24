/**
 * POST /api/painel/precifica/simular — roda o motor de precificação (Fase 3) e
 * retorna o retrato interno do cálculo (custo, horas, 3 preços, margem, SLA,
 * desconto). requireAuth (comercial usa). O cálculo é server-side; o cliente
 * recebe o resultado pronto. Ver lib/precifica/{motor,simulacao}.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { simulate, simulationSchema } from "@backend/lib/precifica/simulacao";
import { redactCostContext } from "@backend/lib/precifica/cost-redaction";
import { canSeeFinanceSensitive } from "@backend/lib/financeiro/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    await requireAuth();
    const body = await req.json();
    const parsed = simulationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await simulate(parsed.data);
    // O preço sai inteiro; o custo que o gerou, só para quem pode ver
    // remuneração — ele embute a folha.
    return NextResponse.json({
      result: redactCostContext(result, await canSeeFinanceSensitive()),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
