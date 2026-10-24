/**
 * POST /api/cron/contratos-renovacao — renova automaticamente os contratos
 * assinados com autoRenew ligado cujo vencimento entrou na janela de
 * antecedência (Fase 9 — §16), em TODOS os espaços (sem cookie/sessão pra
 * resolver "o espaço ativo", por isso itera SPACE_IDS explicitamente).
 * Protegido por segredo: exige o header `x-cron-secret` igual a
 * CRON_SECRET (mesmo padrão de /api/cron/financeiro-recorrentes). Acionar
 * pelo N8N (diário).
 *
 * Sem CRON_SECRET configurado o endpoint fica desligado (503). Erro em UM
 * contrato não interrompe os demais.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  listContractsDueForRenewal,
  renewContract,
} from "@backend/lib/contratos/repository";
import { SPACE_IDS } from "@backend/lib/spaces/config";
import { logError } from "@backend/lib/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        {
          error:
            "Renovação de contratos desativada: CRON_SECRET não configurado.",
        },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    let checked = 0;
    let renewed = 0;
    let errors = 0;
    for (const space of SPACE_IDS) {
      const due = await listContractsDueForRenewal(space);
      checked += due.length;
      for (const contract of due) {
        try {
          const result = await renewContract(contract.id, space);
          if (result) renewed++;
        } catch (err) {
          errors++;
          try {
            await logError({
              scope: "financeiro",
              action: "billing-reprocess",
              error: err,
              message: `Falha ao renovar o contrato ${contract.id}.`,
              space,
              metadata: {
                contractId: contract.id,
                proposalId: contract.proposalId ?? undefined,
                renewalDueDate: contract.endDate,
              },
            });
          } catch {
            // logError não deveria lançar — se lançar, não pode propagar (o
            // lote já contabilizou o erro em `errors++` e segue pro próximo).
          }
        }
      }
    }

    return NextResponse.json({ ok: true, checked, renewed, errors });
  } catch (error) {
    return handleApiError(error);
  }
}
