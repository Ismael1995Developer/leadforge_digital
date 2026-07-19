/**
 * POST /api/painel/propostas/from-quote — gera uma proposta a partir de uma
 * simulação da calculadora (Fase 4). Re-executa o motor no servidor e congela
 * o retrato do cálculo. Ver lib/propostas/repository.createProposalFromQuote.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { z } from "zod";
import { createProposalFromQuote } from "@/lib/propostas/repository";
import { simulationSchema } from "@/lib/precifica/simulacao";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  title: z.string().trim().min(2, "Informe um título").max(200),
  dealId: z.string().max(40).optional(),
  sim: simulationSchema,
});

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = bodySchema.safeParse(body);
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
