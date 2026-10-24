/**
 * POST /api/painel/contratos/[id]/reprocessar-cobranca — recuperação
 * administrativa de faturamento incompleto num Contract já ASSINADO.
 *
 * Não reassina, não recria o Contract, não mexe na Proposal nem ativa
 * serviços de novo — chama só syncInvoicesForSignedContract (idempotente por
 * linha), que cria SOMENTE a Invoice (RECURRING_FEE/SETUP) que ainda falta.
 * Nada vem do body: `space` é o ativo da sessão, `proposalId`/`contractId`
 * vêm do Contract carregado pelo `id` da rota — nunca de input do cliente.
 *
 * Ver lib/propostas.syncInvoicesForSignedContract e a auditoria do fluxo
 * "Contract SIGNED → Proposal COMPLETED → Invoices".
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import {
  BadRequestError,
  NotFoundError,
  handleApiError,
} from "@backend/lib/api";
import { getContract } from "@backend/lib/contratos/repository";
import { syncInvoicesForSignedContract } from "@backend/lib/propostas/repository";
import { getActiveSpaceId } from "@backend/lib/spaces/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const space = await getActiveSpaceId();

    const contract = await getContract(id, space);
    if (!contract) throw new NotFoundError("Contrato não encontrado");
    if (contract.status !== "SIGNED") {
      throw new BadRequestError(
        "A cobrança só pode ser reprocessada com o contrato assinado.",
      );
    }
    if (!contract.proposalId) {
      throw new BadRequestError(
        "Este contrato não tem uma proposta de origem vinculada.",
      );
    }

    const created = await syncInvoicesForSignedContract(
      contract.proposalId,
      contract.id,
      space,
      user.id,
    );

    return NextResponse.json({ created });
  } catch (error) {
    return handleApiError(error);
  }
}
