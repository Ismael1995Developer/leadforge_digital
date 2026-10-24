/**
 * POST /api/cron/comercial-reconciliacao — repara em lote os pontos onde um
 * efeito pós-commit pode ficar pendente sem travar nada (PR9C + PR11):
 * Proposal ACCEPTED sem o artefato obrigatório (Invoice avulsa/Contract),
 * Invoice de cobrança inicial já PAID cujo Deal não avançou pra WON, e
 * Client ativado sem a Task de Kickoff correspondente. Roda em TODOS os
 * espaços (sem cookie/sessão pra resolver "o espaço ativo", por isso itera
 * SPACE_IDS explicitamente — nunca recebe tenant/space do corpo). O
 * reconciliador de Kickoff (correção pós-#294, item 10) TAMBÉM itera todos
 * os tenants ativos (`listActiveTenantIds`) — os outros dois continuam de
 * propósito assumindo o tenant único padrão. Mesmo padrão de segredo de
 * `/api/cron/contratos-renovacao`.
 *
 * Sem CRON_SECRET configurado o endpoint fica desligado (503). Lotes
 * limitados por espaço (ver `RECONCILIATION_BATCH_LIMIT`) — nunca varre a
 * tabela inteira de uma vez. Erro em UM registro não interrompe os demais
 * (contabilizado nos reconciliadores, ver `comercial/reconciliacao.ts`).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  reconcileAcceptedProposals,
  reconcilePaidInitialCharges,
  reconcileMissingKickoffTasks,
  listActiveTenantIds,
} from "@backend/lib/comercial/reconciliacao";
import { SPACE_IDS } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RECONCILIATION_BATCH_LIMIT = 50;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        {
          error:
            "Reconciliação comercial desativada: CRON_SECRET não configurado.",
        },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const acceptedProposals = { scanned: 0, repaired: 0, noop: 0, failed: 0 };
    const paidInitialCharges = { scanned: 0, repaired: 0, noop: 0, failed: 0 };
    const missingKickoffTasks = { scanned: 0, repaired: 0, noop: 0, failed: 0 };

    for (const space of SPACE_IDS) {
      const proposalsResult = await reconcileAcceptedProposals({
        space,
        limit: RECONCILIATION_BATCH_LIMIT,
      });
      acceptedProposals.scanned += proposalsResult.scanned;
      acceptedProposals.repaired += proposalsResult.repaired;
      acceptedProposals.noop += proposalsResult.noop;
      acceptedProposals.failed += proposalsResult.failed;

      const invoicesResult = await reconcilePaidInitialCharges({
        space,
        limit: RECONCILIATION_BATCH_LIMIT,
      });
      paidInitialCharges.scanned += invoicesResult.scanned;
      paidInitialCharges.repaired += invoicesResult.repaired;
      paidInitialCharges.noop += invoicesResult.noop;
      paidInitialCharges.failed += invoicesResult.failed;
    }

    // Multi-tenant (correção pós-#294, item 10) — SOMENTE o reconciliador de
    // Kickoff itera tenants ativos; os dois de cima continuam assumindo o
    // tenant único padrão de propósito (débito pré-existente e generalizado,
    // fora de escopo deste PR — ver comentário em `listActiveTenantIds`).
    const activeTenantIds = await listActiveTenantIds();
    for (const tenantId of activeTenantIds) {
      for (const space of SPACE_IDS) {
        const kickoffResult = await reconcileMissingKickoffTasks({
          tenantId,
          space,
          limit: RECONCILIATION_BATCH_LIMIT,
        });
        missingKickoffTasks.scanned += kickoffResult.scanned;
        missingKickoffTasks.repaired += kickoffResult.repaired;
        missingKickoffTasks.noop += kickoffResult.noop;
        missingKickoffTasks.failed += kickoffResult.failed;
      }
    }

    return NextResponse.json({
      ok: true,
      acceptedProposals,
      paidInitialCharges,
      missingKickoffTasks,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
