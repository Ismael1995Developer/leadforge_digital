/**
 * POST /api/machine/propostas/[id]/enviar — equivalente de máquina de
 * /api/painel/propostas/[id]/enviar (Fase 11, §20). Transiciona DRAFT →
 * SENT; exige "space" no corpo (sem cookie de sessão pra resolver o espaço
 * ativo). Autenticação por segredo, ver lib/machine-auth.
 *
 * IMPORTANTE (§21 — aprovação humana): se a proposta tiver
 * `requiresApproval: true`, isto NÃO bloqueia o envio (o envio em si não é
 * o gate; a aprovação é). Workflows de n8n devem checar esse campo na
 * resposta de /api/machine/propostas antes de chamar esta rota — não existe
 * (e não vai existir) uma rota de máquina para aprovar proposta. Aprovação
 * continua 100% humana, pelo painel. Ver docs/n8n/README.md.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireMachineAuth } from "@backend/lib/machine-auth";
import { handleApiError, BadRequestError } from "@backend/lib/api";
import { z } from "zod";
import { sendProposal } from "@backend/lib/propostas/repository";
import { isSpaceId } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({ space: z.string() });

export async function POST(req: NextRequest, { params }: Params) {
  try {
    requireMachineAuth(req);
    const body = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success || !isSpaceId(parsed.data.space)) {
      throw new BadRequestError("Informe um espaço válido no corpo.");
    }
    const { id } = await params;
    const proposal = await sendProposal(id, parsed.data.space);
    return NextResponse.json({ proposal });
  } catch (error) {
    return handleApiError(error);
  }
}
