/**
 * POST /api/machine/precifica/simular — equivalente de máquina de
 * /api/painel/precifica/simular (Fase 11, §20). Autenticação por segredo
 * (ver lib/machine-auth) em vez de sessão — pensada pro n8n chamar direto.
 * Sem campo "space": simulate() resolve o serviço só por tenantId, sem
 * depender de espaço. Contrato completo em docs/n8n/README.md.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireMachineAuth } from "@backend/lib/machine-auth";
import { handleApiError } from "@backend/lib/api";
import { simulate, simulationSchema } from "@backend/lib/precifica/simulacao";
import { systemPricingTenantId } from "@backend/lib/precifica/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    requireMachineAuth(req);
    const body = await req.json();
    const parsed = simulationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await simulate(
      parsed.data,
      undefined,
      // Rota de máquina: não há sessão para resolver tenant.
      systemPricingTenantId(),
    );
    return NextResponse.json({ result });
  } catch (error) {
    return handleApiError(error);
  }
}
