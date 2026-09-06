/**
 * PR9C — Reconciliação comercial: repara os dois pontos onde um efeito
 * pós-commit pode ficar pendente sem que nada trave (crash, exceção
 * engolida, replay perdido) e sem depender de o operador perceber:
 *
 * 1. `reconcileAcceptedProposals` — Proposal já ACCEPTED sem o artefato
 *    obrigatório (Invoice avulsa one-time, ou Contract recorrente).
 * 2. `reconcilePaidInitialCharges` — Invoice de cobrança inicial já PAID
 *    cujo Deal ainda não avançou pra WON.
 * 3. `reconcileMissingKickoffTasks` (PR11) — Client ativado
 *    (`contract.client_activated`/`deal.client_activated`) cujo Kickoff
 *    best-effort falhou (ou nunca rodou, ex.: PATCH manual de reativação).
 *
 * Os três só chamam os MESMOS caminhos idempotentes já usados no fluxo
 * normal (`ensureAcceptedProposalArtifacts`,
 * `advanceDealAfterInitialChargeSettled`, `ensureKickoffTask`) — nunca
 * escrevem Contract/Invoice/Deal.stage/Task diretamente, nunca decidem
 * regra de negócio nova. Não confiam em nenhum sinal externo (n8n só pode
 * CHAMAR o cron que usa isto, nunca decide o que reparar).
 *
 * Hotfix pós-#283 (item 1/2): `limit` limita quantos REPAROS serão
 * tentados, nunca quantos registros históricos podem ser examinados. Os
 * dois reconciliadores paginam internamente por keyset (`updatedAt, id`)
 * em páginas pequenas, classificam e buscam artefatos/pré-requisitos em
 * BATCH por página (sem N+1), e só param de avançar o cursor quando
 * acumular `limit` REPARÁVEIS ou a tabela acabar.
 *
 * Hotfix pós-#284 (este arquivo): "pending" não bastava — uma Proposal sem
 * artefato podia estar assim por um motivo NUNCA resolvível sozinho
 * (e-mail inválido, CPF/CNPJ ausente, Client bloqueado, billing plan
 * inválido) ou uma Invoice paga podia ter o financial gate genuinamente
 * incompleto (outra cobrança inicial ainda PENDING/CANCELLED). Sem
 * distinguir isso de "realmente reparável", um lote de registros
 * unresolved/bloqueados antigos consumia o `limit` inteiro pra sempre,
 * escondendo candidatos posteriores genuinamente reparáveis atrás deles —
 * `limit` virava starvation disfarçada de proteção. Agora um
 * classificador READ-ONLY (`classifyAcceptedProposalArtifact` /
 * `isInitialChargeGateEligible`) decide, ainda na fase de scan, se cada
 * candidato é `repairable` (só esses consomem o budget de `limit`) ou
 * `unresolved`/`not_applicable` (contabilizados, mas o scan CONTINUA
 * paginando). A escrita em si continua 100% autoritativa (fresh ACCEPTED
 * gate, locks, `ArtifactOutcome`) — o classificador nunca cria nada,
 * só decide quem entra na fila de tentativa.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { SpaceId } from "@/lib/spaces/config";
import type { ProposalItem } from "@/lib/propostas/types";
import { hasAnyRecurringItem } from "@/lib/propostas/types";
import { ProposalNotInExpectedStatusError } from "@/lib/propostas/status";
import {
  getProposal,
  ensureAcceptedProposalArtifacts,
} from "@/lib/propostas/repository";
import {
  assertProposalReadyForContract,
  assertClientDataReadyForContract,
  type ProposalReadyForContractInput,
} from "@/lib/contratos/repository";
import { isValidContractEmail } from "@/lib/contratos/status";
import {
  advanceDealAfterInitialChargeSettled,
  isInitialChargeGateEligible,
} from "@/lib/crm/repository";
import { logError } from "@/lib/observability/logger";
import { ensureKickoffTask, type KickoffOrigin } from "@/lib/clientes/kickoff";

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
 * Hotfix pós-#284 (item 1): classificador READ-ONLY compartilhado —
 * decide se uma Proposal ACCEPTED sem artefato ainda tem chance real de
 * reparo, ou se está genuinamente bloqueada por um pré-requisito ausente.
 * NUNCA cria nada. Reaproveita as MESMAS funções de validação do caminho
 * real de criação (`assertProposalReadyForContract`,
 * `assertClientDataReadyForContract`, `isValidContractEmail`) — nunca uma
 * regra paralela que possa divergir.
 */
export type ArtifactReadiness =
  | { kind: "existing" }
  | { kind: "repairable" }
  | { kind: "unresolved"; reason: string }
  | { kind: "not_applicable" };

interface ClassifyAcceptedProposalArtifactInput {
  status: string;
  deletedAt: Date | null;
  recurring: boolean;
  hasArtifact: boolean;
  proposal: ProposalReadyForContractInput;
  client: {
    personType: string | null;
    cpfCnpj: string | null;
    billingBlocked: boolean;
    email: string | null;
  } | null;
}

export function classifyAcceptedProposalArtifact(
  input: ClassifyAcceptedProposalArtifactInput,
): ArtifactReadiness {
  if (input.hasArtifact) return { kind: "existing" };
  if (input.status !== "ACCEPTED" || input.deletedAt) {
    return { kind: "not_applicable" };
  }

  if (!input.recurring) {
    // One-time: `syncProposalInvoice`/`createInvoice` não tem checagem de
    // CPF/CNPJ/e-mail/bloqueio — o único pré-requisito real é ter cliente
    // vinculado (sem isso, `createInvoice` não tem pra quem faturar).
    if (!input.proposal.clientId) {
      return {
        kind: "unresolved",
        reason: "Essa proposta não tem cliente vinculado",
      };
    }
    return { kind: "repairable" };
  }

  try {
    assertProposalReadyForContract(input.proposal);
  } catch (err) {
    if (err instanceof ProposalNotInExpectedStatusError) {
      return { kind: "not_applicable" };
    }
    return { kind: "unresolved", reason: (err as Error).message };
  }

  if (!input.client) {
    return { kind: "unresolved", reason: "Cliente não encontrado" };
  }
  try {
    assertClientDataReadyForContract(input.client);
  } catch (err) {
    return { kind: "unresolved", reason: (err as Error).message };
  }
  if (!isValidContractEmail(input.client.email)) {
    return {
      kind: "unresolved",
      reason:
        "Cliente sem e-mail válido cadastrado: o contrato não seria gerado nem enviado.",
    };
  }
  return { kind: "repairable" };
}

/**
 * Repara Proposal ACCEPTED sem Invoice/Contract — ver item 6 do PR9C,
 * item 1/2/3/4 do hotfix pós-#284.
 *
 * Fase 1 (scan, sem escrever nada): pagina ACCEPTED por keyset. Por
 * página: classifica recorrente/avulsa, busca artefatos existentes em
 * BATCH (1 query de `Contract` + 1 de `Invoice`), e — só pros candidatos
 * SEM artefato — busca os Clients envolvidos em BATCH (1 query) pra rodar
 * `classifyAcceptedProposalArtifact` inteiramente em memória. `unresolved`
 * é contabilizado como `failed` IMEDIATAMENTE (nunca chega na fase 2) e o
 * scan CONTINUA paginando — não consome o budget de `limit`. Só
 * `repairable` entra na fila de tentativa; o scan para quando ela atinge
 * `limit` ou a tabela acaba.
 *
 * Fase 2 (repair, só nos repairable): chama `ensureAcceptedProposalArtifacts`
 * (que faz a própria releitura fresca sob lock — a classificação da fase 1
 * é só triagem, nunca autoridade) e mapeia o `ArtifactOutcome`:
 * created→repaired, existing/not_applicable→noop, unresolved→failed
 * (uma condição nova, surgida DEPOIS do preflight).
 */
export async function reconcileAcceptedProposals(
  params: ReconciliationParams,
): Promise<ReconciliationSummary> {
  const tenantId = params.tenantId ?? TENANT_ID;
  const { space, limit } = params;

  const repairableIds: string[] = [];
  let scanned = 0;
  let failed = 0;
  let cursor: KeysetCursor | null = null;

  for (;;) {
    if (repairableIds.length >= limit) break;

    const where: Prisma.ProposalWhereInput = {
      tenantId,
      space,
      status: "ACCEPTED",
      deletedAt: null,
    };
    if (cursor) where.OR = keysetCondition(cursor);

    const page = await prisma.proposal.findMany({
      where,
      select: {
        id: true,
        status: true,
        deletedAt: true,
        items: true,
        updatedAt: true,
        clientId: true,
        billingPlanVersion: true,
        contractTermMonths: true,
        recurringCadenceMonths: true,
        setupInstallmentCount: true,
        setupInstallmentCadenceMonths: true,
        commercialTermsSnapshot: true,
        discount: true,
      },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: RECONCILIATION_PAGE_SIZE,
    });
    if (page.length === 0) break;

    scanned += page.length;
    const last = page[page.length - 1];
    cursor = { updatedAt: last.updatedAt, id: last.id };

    const rowById = new Map(page.map((row) => [row.id, row]));
    const recurringIds: string[] = [];
    const oneTimeIds: string[] = [];
    for (const row of page) {
      const items = ((row.items as unknown as ProposalItem[] | null) ??
        []) as ProposalItem[];
      if (hasAnyRecurringItem(items)) recurringIds.push(row.id);
      else oneTimeIds.push(row.id);
    }

    // Hotfix pós-#285 (item 1): `proposalId` é soft-FK (sem `@relation`) —
    // sem escopar tenantId/space, um Contract/Invoice de OUTRO workspace
    // com o MESMO proposalId (dado inconsistente, ou um id reciclado em
    // outro tenant) contaria como "já reconciliado" pra esta Proposal, e
    // nunca seria criado o artefato certo no espaço dela.
    const [contractedRows, invoicedRows] = await Promise.all([
      recurringIds.length
        ? prisma.contract.findMany({
            where: {
              tenantId,
              space,
              proposalId: { in: recurringIds },
              deletedAt: null,
              status: { in: ["DRAFT", "SENT", "SIGNED"] },
            },
            select: { proposalId: true },
          })
        : Promise.resolve([]),
      oneTimeIds.length
        ? prisma.invoice.findMany({
            where: {
              tenantId,
              space,
              proposalId: { in: oneTimeIds },
              deletedAt: null,
            },
            select: { proposalId: true },
          })
        : Promise.resolve([]),
    ]);
    const hasContract = new Set(contractedRows.map((c) => c.proposalId));
    const hasInvoice = new Set(invoicedRows.map((i) => i.proposalId));

    // Só busca Client em BATCH pros recorrentes SEM Contract ainda — item
    // 13 (sem N+1): nunca 1 `getClient` por Proposal candidata da página.
    const missingRecurringIds = recurringIds.filter(
      (id) => !hasContract.has(id),
    );
    const clientIdsToFetch = [
      ...new Set(
        missingRecurringIds
          .map((id) => rowById.get(id)?.clientId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    // Hotfix pós-#285 (item 2): mesmo universo de `getClient` (que sempre
    // filtra `deletedAt: null`) — um Client soft-deleted não pode virar
    // `repairable` por engano (createContract também não o encontraria,
    // via `getClient` dentro de `assertClientReadyForContract`).
    const clientRows = clientIdsToFetch.length
      ? await prisma.client.findMany({
          where: {
            id: { in: clientIdsToFetch },
            tenantId,
            space,
            deletedAt: null,
          },
          select: {
            id: true,
            personType: true,
            cpfCnpj: true,
            billingBlocked: true,
            email: true,
          },
        })
      : [];
    const clientById = new Map(clientRows.map((c) => [c.id, c]));

    const classifyRow = (
      id: string,
      recurring: boolean,
      hasArtifact: boolean,
    ): ArtifactReadiness => {
      const row = rowById.get(id);
      if (!row) return { kind: "not_applicable" };
      return classifyAcceptedProposalArtifact({
        status: row.status,
        deletedAt: row.deletedAt,
        recurring,
        hasArtifact,
        proposal: row as unknown as ProposalReadyForContractInput,
        client: row.clientId ? (clientById.get(row.clientId) ?? null) : null,
      });
    };

    for (const [ids, recurring] of [
      [recurringIds, true],
      [oneTimeIds, false],
    ] as const) {
      for (const id of ids) {
        const hasArtifact = recurring
          ? hasContract.has(id)
          : hasInvoice.has(id);
        const outcome = classifyRow(id, recurring, hasArtifact);
        if (outcome.kind === "repairable") {
          repairableIds.push(id);
        } else if (outcome.kind === "unresolved") {
          failed++;
          await safeLogError({
            scope: "comercial",
            action: "accepted-proposal-reconciliation",
            message: `Proposta ${id} ACCEPTED sem artefato: ${outcome.reason}`,
            tenantId,
            space,
            metadata: { proposalId: id },
          });
        }
        // existing/not_applicable: nada a contabilizar aqui — não é um
        // reparo tentado nem uma falha, e não bloqueia o scan.
      }
    }

    if (page.length < RECONCILIATION_PAGE_SIZE) break; // última página
  }

  let repaired = 0;
  let noop = 0;

  for (const proposalId of repairableIds.slice(0, limit)) {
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
 * WON — ver item 7 do PR9C, item 7/8/9/10 do hotfix pós-#284.
 *
 * Fase 1 (scan): pagina Invoice candidata (PAID, isInitialCharge) por
 * keyset — é só a SEMENTE pra descobrir quais Proposals merecem avaliação,
 * nunca a autoridade sobre o gate. Por página, resolve os proposalIds
 * únicos, busca em BATCH: Proposals (dealId), Deals (stage), e TODAS as
 * Invoices iniciais de cada Proposal (não só as desta página — o gate
 * precisa ver o conjunto completo, ex.: uma 2ª cobrança inicial ainda
 * PENDING que caiu numa página diferente). Usa `isInitialChargeGateEligible`
 * (MESMA regra de `advanceDealAfterInitialChargeSettled`) pra decidir se o
 * gate está completo. Só entra na fila de reparo quando: Deal existe no
 * mesmo tenant/space, `stage !== "WON"`, E o gate está completo — dedupe
 * por `proposalId` (item 9): uma Proposal com 2 Invoices iniciais PAID só
 * é avaliada/adicionada UMA vez.
 *
 * Fase 2 (repair): chama `advanceDealAfterInitialChargeSettled` uma vez
 * por Proposal (idempotente e fail-closed) e RELÊ o Deal depois — só conta
 * `repaired++` se ele estiver `WON` agora.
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
  const seenProposalIds = new Set<string>();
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

    const candidateProposalIds = [
      ...new Set(
        page
          .map((row) => row.proposalId)
          .filter((id): id is string => id !== null)
          .filter((id) => !seenProposalIds.has(id)),
      ),
    ];
    if (candidateProposalIds.length === 0) {
      if (page.length < RECONCILIATION_PAGE_SIZE) break;
      continue;
    }

    const [proposals, allInitialInvoices] = await Promise.all([
      prisma.proposal.findMany({
        where: {
          id: { in: candidateProposalIds },
          tenantId,
          space,
          deletedAt: null,
        },
        select: { id: true, dealId: true },
      }),
      // Item 7: TODAS as invoices iniciais de cada Proposal candidata —
      // não só as vistas nesta página — pra avaliar o gate por completo
      // numa BATCH única (item 8/13: sem N+1 por Proposal).
      prisma.invoice.findMany({
        where: {
          tenantId,
          space,
          proposalId: { in: candidateProposalIds },
          isInitialCharge: true,
          deletedAt: null,
          type: "RECEIVABLE",
        },
        select: { proposalId: true, status: true },
      }),
    ]);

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

    const statusesByProposal = new Map<string, string[]>();
    for (const invoice of allInitialInvoices) {
      if (!invoice.proposalId) continue;
      const list = statusesByProposal.get(invoice.proposalId) ?? [];
      list.push(invoice.status);
      statusesByProposal.set(invoice.proposalId, list);
    }

    for (const proposalId of candidateProposalIds) {
      seenProposalIds.add(proposalId);

      const dealId = dealIdByProposal.get(proposalId);
      if (!dealId) continue; // sem Deal em escopo — nada a reconciliar
      const stage = dealStageById.get(dealId);
      if (!stage || stage === "WON") continue; // já WON, ou Deal fora de escopo

      // Item 7: gate incompleto (outra cobrança inicial ainda PENDING/
      // CANCELLED) → skip classificatório, NUNCA consome o budget de
      // `limit` nem chama `advanceDealAfterInitialChargeSettled` só pra
      // descobrir um no-op previsível.
      const statuses = statusesByProposal.get(proposalId) ?? [];
      if (!isInitialChargeGateEligible(statuses)) continue;

      pending.push({ proposalId, dealId });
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

/**
 * Hotfix pós-#284, item de marcador (PR11): decide se um evento de
 * ativação de Client carrega o marcador que a reconciliação exige pra
 * disparar um Kickoff retroativo. Eventos SEM o marcador (ex.: gravados
 * antes deste PR) são ignorados de propósito — nunca reparados por
 * adivinhação de corte de data (ver comentário em
 * `promoteClientOnContractSignature`, contratos/repository.ts).
 */
function hasKickoffMarker(metadata: Prisma.JsonValue | null): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return false;
  }
  const m = metadata as Record<string, unknown>;
  return m.kickoffRequired === true && m.kickoffVersion === 1;
}

interface KickoffEventRow {
  id: string;
  type: string;
  contractId: string | null;
  proposalId: string | null;
  dealId: string | null;
  metadata: Prisma.JsonValue | null;
}

/**
 * Reconstrói a MESMA origem estruturada que o Kickoff ao vivo usaria —
 * nunca inventa uma nova. `contract.client_activated` carrega
 * `contractId`/`proposalId` como campos próprios do evento;
 * `deal.client_activated` não tem `proposalId` como campo do evento (só
 * `dealId`), por isso depende do `metadata.proposalId` que
 * `wonTransition.ts` grava quando o chamador (`markDealWon`) tem a
 * Proposal em mãos — sem ele, este evento não tem como ser reconciliado
 * (fail-closed: não adivinha "a última Proposal deste Deal").
 */
function resolveKickoffOriginFromEvent(
  row: KickoffEventRow,
): KickoffOrigin | null {
  if (row.type === "contract.client_activated") {
    return row.contractId
      ? {
          kind: "contract",
          contractId: row.contractId,
          proposalId: row.proposalId,
        }
      : null;
  }
  if (row.type === "deal.client_activated") {
    const metadata = row.metadata as Record<string, unknown> | null;
    const proposalId =
      typeof metadata?.proposalId === "string" ? metadata.proposalId : null;
    return proposalId ? { kind: "proposal", proposalId } : null;
  }
  return null;
}

/**
 * Repara Client ativado (`contract.client_activated`/`deal.client_activated`,
 * só os que carregam o marcador `kickoffRequired`/`kickoffVersion`, ver
 * `hasKickoffMarker`) sem a Task de Kickoff correspondente — auditoria
 * PR11 §14/§15.
 *
 * Fase 1 (scan, sem escrever nada): pagina `CommercialFlowEvent` dos dois
 * tipos por keyset (`createdAt, id` — este modelo não tem `updatedAt`).
 * Por página: descarta eventos sem o marcador (não contam como `failed`,
 * só não entram na fila — mesmo idioma de "unresolved nunca é isso" dos
 * outros dois reconciliadores, aqui é "not_applicable" mesmo). Resolve a
 * origem (`resolveKickoffOriginFromEvent`) e busca em BATCH os
 * Contracts/Proposals referenciados (escopados por tenant/space — mesmo
 * cuidado de soft-FK dos outros reconciliadores) pra descobrir o
 * `clientId` e confirmar que o Client ainda está ACTIVE no mesmo escopo.
 * Só entra na fila quem resolve origem + Client ACTIVE em escopo.
 *
 * Fase 2 (repair): por candidato, RELÊ o evento fresco (a classificação da
 * fase 1 é só triagem) e chama `ensureKickoffTask` — que já é 100%
 * idempotente e fail-closed por si só (revalida o Client sob lock, nunca
 * duplica por causa da mesma origem estruturada). `repaired` só conta
 * quando a Task não existia antes da chamada; do contrário `noop`.
 */
export async function reconcileMissingKickoffTasks(
  params: ReconciliationParams,
): Promise<ReconciliationSummary> {
  const tenantId = params.tenantId ?? TENANT_ID;
  const { space, limit } = params;

  const repairableEventIds: string[] = [];
  let scanned = 0;
  let cursor: { createdAt: Date; id: string } | null = null;

  for (;;) {
    if (repairableEventIds.length >= limit) break;

    const where: Prisma.CommercialFlowEventWhereInput = {
      tenantId,
      space,
      type: { in: ["contract.client_activated", "deal.client_activated"] },
    };
    if (cursor) {
      where.OR = [
        { createdAt: { gt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { gt: cursor.id } },
      ];
    }

    const page = await prisma.commercialFlowEvent.findMany({
      where,
      select: {
        id: true,
        type: true,
        contractId: true,
        proposalId: true,
        dealId: true,
        metadata: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: RECONCILIATION_PAGE_SIZE,
    });
    if (page.length === 0) break;

    scanned += page.length;
    const last = page[page.length - 1];
    cursor = { createdAt: last.createdAt, id: last.id };

    const marked = page.filter((row) => hasKickoffMarker(row.metadata));
    const withOrigin = marked
      .map((row) => ({ row, origin: resolveKickoffOriginFromEvent(row) }))
      .filter(
        (c): c is { row: (typeof marked)[number]; origin: KickoffOrigin } =>
          c.origin !== null,
      );

    const contractIds = [
      ...new Set(
        withOrigin
          .filter((c) => c.origin.kind === "contract")
          .map((c) => (c.origin as { contractId: string }).contractId),
      ),
    ];
    const proposalIds = [
      ...new Set(
        withOrigin
          .filter((c) => c.origin.kind === "proposal")
          .map((c) => (c.origin as { proposalId: string }).proposalId),
      ),
    ];

    // Hotfix pós-#285 (item 1, reaplicado aqui): `contractId`/`proposalId`
    // são soft-FK — sem escopar tenantId/space, um id reciclado em outro
    // tenant nunca pode ceder um `clientId` de outro workspace.
    const [contracts, proposals] = await Promise.all([
      contractIds.length
        ? prisma.contract.findMany({
            where: {
              id: { in: contractIds },
              tenantId,
              space,
              deletedAt: null,
            },
            select: { id: true, clientId: true },
          })
        : Promise.resolve([]),
      proposalIds.length
        ? prisma.proposal.findMany({
            where: {
              id: { in: proposalIds },
              tenantId,
              space,
              deletedAt: null,
            },
            select: { id: true, clientId: true },
          })
        : Promise.resolve([]),
    ]);
    const contractById = new Map(contracts.map((c) => [c.id, c]));
    const proposalById = new Map(proposals.map((p) => [p.id, p]));

    const clientIdByEventId = new Map<string, string>();
    for (const { row, origin } of withOrigin) {
      const clientId =
        origin.kind === "contract"
          ? contractById.get(origin.contractId)?.clientId
          : proposalById.get(origin.proposalId)?.clientId;
      if (clientId) clientIdByEventId.set(row.id, clientId);
    }

    const candidateClientIds = [...new Set(clientIdByEventId.values())];
    const activeClients = candidateClientIds.length
      ? await prisma.client.findMany({
          where: {
            id: { in: candidateClientIds },
            tenantId,
            space,
            deletedAt: null,
            status: "ACTIVE",
          },
          select: { id: true },
        })
      : [];
    const activeClientIds = new Set(activeClients.map((c) => c.id));

    for (const { row } of withOrigin) {
      const clientId = clientIdByEventId.get(row.id);
      // Sem clientId resolvido (Contract/Proposal fora de escopo, ou sem
      // clientId), ou Client não mais ACTIVE (revertido, pausado, apagado
      // desde a ativação): not_applicable — nunca conta como failed, só
      // não entra na fila.
      if (!clientId || !activeClientIds.has(clientId)) continue;
      repairableEventIds.push(row.id);
    }

    if (page.length < RECONCILIATION_PAGE_SIZE) break; // última página
  }

  let repaired = 0;
  let noop = 0;
  let failed = 0;

  for (const eventId of repairableEventIds.slice(0, limit)) {
    try {
      const event = await prisma.commercialFlowEvent.findFirst({
        where: { id: eventId, tenantId, space },
        select: {
          id: true,
          type: true,
          contractId: true,
          proposalId: true,
          dealId: true,
          metadata: true,
        },
      });
      if (!event || !hasKickoffMarker(event.metadata)) {
        noop++;
        continue;
      }
      const origin = resolveKickoffOriginFromEvent(event);
      if (!origin) {
        noop++;
        continue;
      }

      const clientId =
        origin.kind === "contract"
          ? (
              await prisma.contract.findFirst({
                where: {
                  id: origin.contractId,
                  tenantId,
                  space,
                  deletedAt: null,
                },
                select: { clientId: true },
              })
            )?.clientId
          : (
              await prisma.proposal.findFirst({
                where: {
                  id: origin.proposalId,
                  tenantId,
                  space,
                  deletedAt: null,
                },
                select: { clientId: true },
              })
            )?.clientId;
      if (!clientId) {
        noop++;
        continue;
      }

      const dealId =
        origin.kind === "proposal"
          ? event.dealId
          : ((
              await prisma.proposal.findFirst({
                where: {
                  id: origin.proposalId ?? undefined,
                  tenantId,
                  space,
                  deletedAt: null,
                },
                select: { dealId: true },
              })
            )?.dealId ?? null);

      const existing = await prisma.task.findFirst({
        where: {
          clientId,
          type: "MEETING",
          deletedAt: null,
          ...(origin.kind === "contract"
            ? { contractId: origin.contractId }
            : { proposalId: origin.proposalId }),
        },
        select: { id: true },
      });
      if (existing) {
        noop++;
        continue;
      }

      await ensureKickoffTask({ tenantId, space, clientId, dealId, origin });
      repaired++;
    } catch (err) {
      failed++;
      await safeLogError({
        scope: "comercial",
        action: "kickoff-task-reconciliation",
        error: err,
        message: `Falha ao reconciliar a Task de Kickoff do evento ${eventId}.`,
        tenantId,
        space,
        metadata: { eventId },
      });
    }
  }

  return { scanned, repaired, noop, failed };
}
