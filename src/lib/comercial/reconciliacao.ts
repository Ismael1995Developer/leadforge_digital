/**
 * PR9C — Reconciliação comercial: repara os dois pontos onde um efeito
 * pós-commit pode ficar pendente sem que nada trave (crash, exceção
 * engolida, replay perdido) e sem depender de o operador perceber:
 *
 * 1. `reconcileAcceptedProposals` — Proposal já ACCEPTED sem o artefato
 *    obrigatório (Invoice avulsa one-time, ou Contract recorrente).
 * 2. `reconcilePaidInitialCharges` — Invoice de cobrança inicial já PAID
 *    cujo Deal ainda não avançou pra WON.
 *
 * Os dois só chamam os MESMOS caminhos idempotentes já usados no fluxo
 * normal (`ensureAcceptedProposalArtifacts`,
 * `advanceDealAfterInitialChargeSettled`) — nunca escrevem Contract/
 * Invoice/Deal.stage diretamente, nunca decidem regra de negócio nova.
 * Não confiam em nenhum sinal externo (n8n só pode CHAMAR o cron que usa
 * isto, nunca decide o que reparar).
 *
 * Hotfix pós-#283 (item 1/2): `limit` limita quantos REPAROS serão
 * tentados, nunca quantos registros históricos podem ser examinados. A
 * versão anterior fazia `findMany({take: limit})` direto — depois que os
 * primeiros `limit` registros ganhavam o artefato, o reconciliador ficava
 * pra sempre reexaminando os MESMOS `limit` no-ops antigos (starvation:
 * nenhum registro mais novo, que continua pendente de verdade, é
 * alcançado). Agora pagina internamente por keyset (`updatedAt, id`) em
 * páginas pequenas, classifica e busca artefatos em BATCH por página (sem
 * N+1), e só para de avançar o cursor quando acumular `limit` pendentes
 * REAIS ou a tabela acabar — só então tenta reparar, no máximo, esses
 * `limit`.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@/lib/spaces/config";
import type { ProposalItem } from "@/lib/propostas/types";
import { hasAnyRecurringItem } from "@/lib/propostas/types";
import {
  getProposal,
  ensureAcceptedProposalArtifacts,
} from "@/lib/propostas/repository";
import { advanceDealAfterInitialChargeSettled } from "@/lib/crm/repository";
import { logError } from "@/lib/observability/logger";

const TENANT_ID = "leadforge";

/** Tamanho de página do scan interno — deliberadamente menor que `limit`
 *  pra exercitar (e provar, em teste) a travessia de múltiplas páginas. */
const RECONCILIATION_PAGE_SIZE = 20;

export interface ReconciliationSummary {
  scanned: number;
  repaired: number;
  noop: number;
  failed: number;
}

export interface ReconciliationParams {
  tenantId?: string;
  space: SpaceId;
  limit: number;
}

interface KeysetCursor {
  updatedAt: Date;
  id: string;
}

/** Condição keyset (`updatedAt` ASC, `id` ASC) — mesma forma pras duas
 *  tabelas paginadas (Proposal/Invoice têm ambos os campos com esse nome). */
function keysetCondition(
  cursor: KeysetCursor,
): Array<{ updatedAt: Date | { gt: Date }; id?: { gt: string } }> {
  return [
    { updatedAt: { gt: cursor.updatedAt } },
    { updatedAt: cursor.updatedAt, id: { gt: cursor.id } },
  ];
}

async function safeLogError(input: Parameters<typeof logError>[0]) {
  try {
    await logError(input);
  } catch {
    // logError não pode propagar por cima do erro original.
  }
}

/**
 * Repara Proposal ACCEPTED sem Invoice/Contract — ver item 6 do PR9C.
 *
 * Fase 1 (scan, sem escrever nada): pagina ACCEPTED por keyset, classifica
 * cada página com `hasAnyRecurringItem` e busca em BATCH (1 query de
 * `Contract` pros ids recorrentes da página + 1 de `Invoice` pros ids
 * avulsos) quais já têm o artefato — só os que NÃO têm entram na lista de
 * pendentes. Continua até acumular `limit` pendentes ou a tabela acabar.
 *
 * Fase 2 (repair, só nos pendentes reais): chama
 * `ensureAcceptedProposalArtifacts` (que faz a própria releitura fresca sob
 * lock — a checagem da fase 1 é só triagem, nunca autoridade) e mapeia o
 * `ArtifactOutcome` pra contabilidade (item 8): created→repaired,
 * existing/not_applicable→noop, unresolved→failed + logError.
 */
export async function reconcileAcceptedProposals(
  params: ReconciliationParams,
): Promise<ReconciliationSummary> {
  const tenantId = params.tenantId ?? TENANT_ID;
  const { space, limit } = params;

  const pendingIds: string[] = [];
  let scanned = 0;
  let cursor: KeysetCursor | null = null;

  for (;;) {
    if (pendingIds.length >= limit) break;

    const where: Prisma.ProposalWhereInput = {
      tenantId,
      space,
      status: "ACCEPTED",
      deletedAt: null,
    };
    if (cursor) where.OR = keysetCondition(cursor);

    const page = await prisma.proposal.findMany({
      where,
      select: { id: true, items: true, updatedAt: true },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: RECONCILIATION_PAGE_SIZE,
    });
    if (page.length === 0) break;

    scanned += page.length;
    const last = page[page.length - 1];
    cursor = { updatedAt: last.updatedAt, id: last.id };

    const recurringIds: string[] = [];
    const oneTimeIds: string[] = [];
    for (const row of page) {
      const items = ((row.items as unknown as ProposalItem[] | null) ??
        []) as ProposalItem[];
      if (hasAnyRecurringItem(items)) recurringIds.push(row.id);
      else oneTimeIds.push(row.id);
    }

    const [contractedRows, invoicedRows] = await Promise.all([
      recurringIds.length
        ? prisma.contract.findMany({
            where: {
              proposalId: { in: recurringIds },
              deletedAt: null,
              status: { in: ["DRAFT", "SENT", "SIGNED"] },
            },
            select: { proposalId: true },
          })
        : Promise.resolve([]),
      oneTimeIds.length
        ? prisma.invoice.findMany({
            where: { proposalId: { in: oneTimeIds }, deletedAt: null },
            select: { proposalId: true },
          })
        : Promise.resolve([]),
    ]);
    const hasContract = new Set(contractedRows.map((c) => c.proposalId));
    const hasInvoice = new Set(invoicedRows.map((i) => i.proposalId));

    for (const id of recurringIds) {
      if (!hasContract.has(id)) pendingIds.push(id);
    }
    for (const id of oneTimeIds) {
      if (!hasInvoice.has(id)) pendingIds.push(id);
    }

    if (page.length < RECONCILIATION_PAGE_SIZE) break; // última página
  }

  let repaired = 0;
  let noop = 0;
  let failed = 0;

  for (const proposalId of pendingIds.slice(0, limit)) {
    try {
      const proposal = await getProposal(proposalId, space);
      if (!proposal) {
        noop++;
        continue;
      }
      const outcome = await ensureAcceptedProposalArtifacts(proposal, space);
      switch (outcome.kind) {
        case "created":
          repaired++;
          break;
        case "existing":
        case "not_applicable":
          noop++;
          break;
        case "unresolved":
          failed++;
          await safeLogError({
            scope: "comercial",
            action: "accepted-proposal-reconciliation",
            message: `Proposta ${proposalId} ACCEPTED sem artefato: ${outcome.reason}`,
            tenantId,
            space,
            metadata: { proposalId },
          });
          break;
      }
    } catch (err) {
      failed++;
      await safeLogError({
        scope: "comercial",
        action: "accepted-proposal-reconciliation",
        error: err,
        message: `Falha ao reconciliar a proposta ${proposalId}.`,
        tenantId,
        space,
        metadata: { proposalId },
      });
    }
  }

  return { scanned, repaired, noop, failed };
}

/**
 * Repara Invoice de cobrança inicial já PAID cujo Deal ficou preso antes de
 * WON — ver item 7 do PR9C.
 *
 * Fase 1 (scan): pagina Invoice candidata por keyset; por página, busca em
 * BATCH as Proposals (pra achar `dealId`) e os Deals correspondentes (pra
 * checar `stage`) — só entra na lista de pendentes quando existe Deal no
 * MESMO tenant/space e `stage !== "WON"`.
 *
 * Fase 2 (repair): chama `advanceDealAfterInitialChargeSettled` (idempotente
 * e fail-closed — nunca escreve `stage` diretamente) e RELÊ o Deal depois —
 * só conta `repaired++` se ele estiver `WON` agora; se o financial gate
 * ainda não permitiu (ex.: outra Invoice inicial da mesma Proposal ainda
 * não paga), conta `noop++` em vez de mascarar como reparado.
 */
export async function reconcilePaidInitialCharges(
  params: ReconciliationParams,
): Promise<ReconciliationSummary> {
  const tenantId = params.tenantId ?? TENANT_ID;
  const { space, limit } = params;

  interface PendingCharge {
    proposalId: string;
    dealId: string;
  }
  const pending: PendingCharge[] = [];
  let scanned = 0;
  let cursor: KeysetCursor | null = null;

  for (;;) {
    if (pending.length >= limit) break;

    const where: Prisma.InvoiceWhereInput = {
      tenantId,
      space,
      type: "RECEIVABLE",
      isInitialCharge: true,
      status: "PAID",
      deletedAt: null,
      proposalId: { not: null },
    };
    if (cursor) where.OR = keysetCondition(cursor);

    const page = await prisma.invoice.findMany({
      where,
      select: { id: true, proposalId: true, updatedAt: true },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: RECONCILIATION_PAGE_SIZE,
    });
    if (page.length === 0) break;

    scanned += page.length;
    const last = page[page.length - 1];
    cursor = { updatedAt: last.updatedAt, id: last.id };

    const proposalIds = [
      ...new Set(
        page
          .map((row) => row.proposalId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const proposals = proposalIds.length
      ? await prisma.proposal.findMany({
          where: { id: { in: proposalIds }, tenantId, space, deletedAt: null },
          select: { id: true, dealId: true },
        })
      : [];
    const dealIdByProposal = new Map(
      proposals
        .filter((p): p is { id: string; dealId: string } => p.dealId !== null)
        .map((p) => [p.id, p.dealId]),
    );
    const dealIds = [...new Set(dealIdByProposal.values())];
    const deals = dealIds.length
      ? await prisma.deal.findMany({
          where: { id: { in: dealIds }, tenantId, space, deletedAt: null },
          select: { id: true, stage: true },
        })
      : [];
    const dealStageById = new Map(deals.map((d) => [d.id, d.stage]));

    for (const row of page) {
      if (!row.proposalId) continue;
      const dealId = dealIdByProposal.get(row.proposalId);
      if (!dealId) continue; // sem Deal em escopo — nada a reconciliar
      const stage = dealStageById.get(dealId);
      if (!stage || stage === "WON") continue; // já WON, ou Deal fora de escopo
      pending.push({ proposalId: row.proposalId, dealId });
    }

    if (page.length < RECONCILIATION_PAGE_SIZE) break; // última página
  }

  let repaired = 0;
  let noop = 0;
  let failed = 0;

  for (const charge of pending.slice(0, limit)) {
    try {
      await advanceDealAfterInitialChargeSettled({
        proposalId: charge.proposalId,
        tenantId,
        space,
      });
      const dealAfter = await prisma.deal.findFirst({
        where: { id: charge.dealId, tenantId, space, deletedAt: null },
        select: { stage: true },
      });
      if (dealAfter?.stage === "WON") repaired++;
      else noop++; // financial gate ainda não permitiu WON — nunca mascarar
    } catch (err) {
      failed++;
      await safeLogError({
        scope: "comercial",
        action: "paid-initial-charge-reconciliation",
        error: err,
        message: `Falha ao reconciliar a cobrança inicial da proposta ${charge.proposalId}.`,
        tenantId,
        space,
        metadata: { proposalId: charge.proposalId, dealId: charge.dealId },
      });
    }
  }

  return { scanned, repaired, noop, failed };
}
