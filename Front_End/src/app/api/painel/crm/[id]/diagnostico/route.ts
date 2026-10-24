/**
 * GET/PATCH /api/painel/crm/[id]/diagnostico — Diagnóstico comercial
 * progressivo do Deal (PR 4). GET devolve o valor salvo + sugestão de
 * pré-preenchimento a partir do Onboarding vinculado (quando houver) +
 * estado de conclusão derivado — nunca persiste nada. PATCH salva um
 * patch parcial (merge determinístico, nunca substitui grupo inteiro).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  getDealCommercialDiagnosis,
  saveDealCommercialDiagnosis,
} from "@backend/lib/crm/repository";
import { commercialDiagnosisPatchSchema } from "@backend/lib/crm/commercial-diagnosis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const result = await getDealCommercialDiagnosis(id);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const body = await req.json();
    const parsed = commercialDiagnosisPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await saveDealCommercialDiagnosis(id, parsed.data, user.id);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
