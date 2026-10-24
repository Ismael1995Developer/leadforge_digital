/**
 * POST /api/painel/propostas/from-quote — gera uma proposta a partir de uma
 * simulação da calculadora (Fase 4). Re-executa o motor no servidor e congela
 * o retrato do cálculo. Ver lib/propostas/repository.createProposalFromQuote.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { createProposalFromQuote } from "@backend/lib/propostas/repository";
import { createProposalFromQuoteSchema } from "@backend/lib/propostas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createProposalFromQuoteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const proposal = await createProposalFromQuote(parsed.data, user.id);
    return NextResponse.json({ proposal }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
