/**
 * POST /api/machine/propostas — equivalente de máquina de
 * /api/painel/propostas/from-quote (Fase 11, §20). Gera proposta a partir de
 * uma simulação, igual ao painel; só troca sessão por segredo (ver
 * lib/machine-auth) e exige "space" explícito no corpo (sem cookie).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireMachineAuth } from "@backend/lib/machine-auth";
import { handleApiError, BadRequestError } from "@backend/lib/api";
import { z } from "zod";
import { createProposalFromQuote } from "@backend/lib/propostas/repository";
import { createProposalFromQuoteSchema } from "@backend/lib/propostas/validation";
import { isSpaceId } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = createProposalFromQuoteSchema.extend({ space: z.string() });

export async function POST(req: NextRequest) {
  try {
    requireMachineAuth(req);
    const body = await req.json();
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    if (!isSpaceId(parsed.data.space)) {
      throw new BadRequestError("Espaço inválido.");
    }
    const proposal = await createProposalFromQuote(
      parsed.data,
      undefined,
      parsed.data.space,
    );
    return NextResponse.json({ proposal }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
