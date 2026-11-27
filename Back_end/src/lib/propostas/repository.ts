/**
 * Repositório do módulo Propostas. Os itens são um snapshot (nome+preço no
 * momento da criação). Escopado pelo espaço ativo.
 */

import { prisma } from "@backend/lib/prisma";
import { randomUUID } from "crypto";
import {
  Prisma,
  type Proposal,
  type ProposalVersion,
  type ProposalStatus,
  type Recurrence,
} from "@prisma/client";
import {
  NotFoundError,
  BadRequestError,
  ConflictError,
} from "@backend/lib/api";
import {
  canTransition,
  defaultValidUntil,
  isAwaitingAcceptance,
  isExpired,
  minValidUntilAt,
  splitProposalAmounts,
  ProposalNotInExpectedStatusError,
} from "./status";
import { getBusinessHours } from "@backend/lib/empresa/repository";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSpace, isSpaceId } from "@backend/lib/spaces/config";
import type { SpaceId } from "@backend/lib/spaces/config";
import { getSpaceLogo } from "@backend/lib/marca/repository";
import { getClientLogoForEmbedding } from "@backend/lib/marca/client-brand";
import {
  createDeal,
  advanceDealOnProposalSent,
  moveDealToRenegotiation,
} from "@backend/lib/crm/repository";
import { resetProposalRecoveryDeadlineWithinLock } from "@backend/lib/crm/recovery-window";
import { acquireStageTransitionLock } from "@backend/lib/crm/stage-lock";
import {
  createContractWithOutcome,
  sendContract,
} from "@backend/lib/contratos/repository";
import { isValidContractEmail } from "@backend/lib/contratos/status";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import {
  cancelProposalFollowUps,
  createProposalFollowUps,
} from "@backend/lib/comercial/follow-up";
import { createInvoice } from "@backend/lib/financeiro/repository";
import { getClient } from "@backend/lib/clientes/repository";
import { assertClientNotBlocked } from "@backend/lib/clientes/blocking";
import { simulate } from "@backend/lib/precifica/simulacao";
import type { SimulationInput } from "@backend/lib/precifica/simulacao";
import type { SimulationResult } from "@backend/lib/precifica/simulacao";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import {
  PROPOSAL_CREATED_AUTOMATION_TYPE,
  PROPOSAL_APPROVED_AUTOMATION_TYPE,
  PROPOSAL_ACCEPTED_AUTOMATION_TYPE,
} from "@backend/lib/automacoes/types";
import type {
  ProposalDTO,
  ProposalPanelDTO,
  ProposalItem,
  ProposalAddonSnapshot,
  ProposalListFilters,
  ProposalDeliverable,
  ProposalVersionDTO,
  QuoteCalculationSnapshot,
} from "./types";
import { hasAnyRecurringItem } from "./types";
import { monthsForCadence } from "@backend/lib/shared/recurrence";
import { logError } from "@backend/lib/observability/logger";
import { startOfOperationDayUtc } from "@backend/lib/shared/dates";
import type {
  ProposalCreateInput,
  ProposalItemLine,
  ProposalUpdateInput,
} from "./validation";
import {
  BillingPlanValidationError,
  validateProposalBillingPlanState,
} from "./billing-plan";
import { parseCommercialTermsV2 } from "./commercial-terms";
import {
  resolveInitialCharge,
  resolveRecurringAmountCents,
} from "./initial-charge";
import {
  createInitialChargeInvoicesTx,
  isUniqueViolation,
  loadAcceptedBillingSnapshot,
  operationTimeZoneSafe,
  resolveProposalNextStep,
  sendInitialChargeEmailSafe,
  type NextStep,
} from "./initial-charge-invoice";
import { isPaymentMethodAllowed } from "./payment-methods";
import {
  initialChargeStateOf,
  worstInitialChargeState,
  type ProposalBillingStatus,
} from "./billing-status";
import { proposalJourneyLabel } from "./jornada";
import { estadoCobranca } from "@backend/lib/cobranca/gate";
import { pageArgs, type Paginated } from "@backend/lib/shared/pagination";
import { proposalListStats, type ProposalListStats } from "./list-stats";
import {
  deriveCanonicalProposal,
  getAmbiguityResolutionCandidates,
} from "./proposal-selection";
import { sendEmail, ensureEmailTransportReady } from "@backend/lib/email";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import { proposalEmail } from "./emails";

const TENANT_ID = "leadforge";

function dec(d: Prisma.Decimal | null): number | null {
  return d == null ? null : Number(d);
}

function assertBillingPlanState(
  input: Parameters<typeof validateProposalBillingPlanState>[0],
): void {
  try {
    validateProposalBillingPlanState(input);
  } catch (error) {
    if (error instanceof BillingPlanValidationError) {
      throw new BadRequestError(error.message);
    }
    throw error;
  }
}

function validatedBillingPlanForProposal(proposal: ProposalDTO) {
  try {
    return validateProposalBillingPlanState({
      billingPlanVersion: proposal.billingPlanVersion,
      contractTermMonths: proposal.contractTermMonths,
      recurringCadenceMonths: proposal.recurringCadenceMonths,
      setupInstallmentCount: proposal.setupInstallmentCount,
      setupInstallmentCadenceMonths: proposal.setupInstallmentCadenceMonths,
      commercialTermsSnapshot: proposal.commercialTermsSnapshot,
      items: proposal.items,
      discountPercent: proposal.discount,
    });
  } catch (error) {
    if (error instanceof BillingPlanValidationError) {
      throw new BadRequestError(error.message);
    }
    throw error;
  }
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

type ProposalWithRelations = Proposal & {
  client?: {
    companyName: string;
    contactName: string | null;
    whatsapp: string | null;
    email: string | null;
  } | null;
  deal?: { title: string } | null;
};

export function toProposalDTO(p: ProposalWithRelations): ProposalDTO {
  const {
    calculationSnapshot,
    approvedAt,
    realizedHours,
    realizedCost,
    acceptedAt,
    commercialTermsSnapshot,
    // Revisão final PR #266 (blocker 1): `client`/`deal` NUNCA podem ir pro
    // `...rest` abaixo — o objeto cru do Prisma inclui `client.email`
    // (selecionado em `includeRelations` pra uso interno de
    // `sendProposalByEmail`), e `...rest` os espalharia inteiros no DTO
    // (inclusive o e-mail), mesmo sem existirem no tipo `ProposalDTO` — o
    // TypeScript não pega isso porque a checagem de excesso de propriedades
    // não vale pra spreads. Só os campos derivados e seguros
    // (`clientName`/`clientWhatsapp`/`dealTitle`) saem daqui.
    client,
    deal,
    // Hotfix final PR 8 (item 4, revisão do hotfix anterior): MESMO
    // problema — excluir do tipo `ProposalDTO` (Omit em types.ts) não
    // impede o objeto CRU de `p` de continuar tendo a propriedade em
    // runtime, e `...rest` a espalharia mesmo assim (TypeScript não
    // checa excesso de propriedade em spread). Bookkeeping interno da
    // expiração — nunca pode vazar pra nenhum DTO servido (painel ou
    // link público). Mesmo idioma de `toPrismaData` (crm/repository.ts).
    /* eslint-disable @typescript-eslint/no-unused-vars */
    expirationEffectsAppliedAt,
    expirationEffectsClaimedAt,
    /* eslint-enable @typescript-eslint/no-unused-vars */
    ...rest
  } = p;
  return {
    ...rest,
    items: Array.isArray(p.items) ? (p.items as unknown as ProposalItem[]) : [],
    discount: dec(p.discount),
    total: Number(p.total),
    validUntil: p.validUntil ? p.validUntil.toISOString() : null,
    calculationSnapshot:
      (calculationSnapshot as ProposalDTO["calculationSnapshot"]) ?? null,
    commercialTermsSnapshot:
      commercialTermsSnapshot == null
        ? null
        : parseCommercialTermsV2(commercialTermsSnapshot),
    approvedAt: approvedAt ? approvedAt.toISOString() : null,
    realizedHours: dec(realizedHours),
    realizedCost: dec(realizedCost),
    acceptedAt: acceptedAt ? acceptedAt.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null,
    clientName: client?.companyName ?? null,
    clientWhatsapp: client?.whatsapp ?? null,
    dealTitle: deal?.title ?? null,
  };
}

/**
 * Projeção PANEL-ONLY (revisão final PR #266, blocker 1) — só chamar em
 * caminhos comprovadamente autenticados do painel (`getProposal`,
 * `listProposals`, `ensureProposalShareToken`). NUNCA usar em
 * `getProposalByShareToken`/`markSentByShareToken`/`markViewedByShareToken`/
 * `markExpiredIfPastDue` nem em qualquer função que alimente a página
 * pública `/proposta/[token]` — essas continuam em `toProposalDTO` (base,
 * sem e-mail), que é o que garante o e-mail do cliente nunca ir parar no
 * payload RSC servido pro componente "use client" da proposta pública.
 */
function toProposalPanelDTO(p: ProposalWithRelations): ProposalPanelDTO {
  return { ...toProposalDTO(p), clientEmail: p.client?.email ?? null };
}

const includeRelations = {
  client: {
    select: {
      companyName: true,
      contactName: true,
      whatsapp: true,
      email: true,
    },
  },
  deal: { select: { title: true } },
} satisfies Prisma.ProposalInclude;

/**
 * Gate central de Qualificação (PR 5, §3): nenhuma Proposal nasce sem
 * cliente qualificado — nem via painel, nem via `/api/machine/propostas`
 * (N8N, sem sessão humana). `tenantId`/`space` sempre vêm de quem chama
 * (já resolvidos no servidor, nunca do browser) — nunca resolvidos aqui
 * por sessão, pra funcionar igual nos dois contextos.
 *
 * Regras (nunca aceita bypass por flag tipo `skipQualification`/`force`):
 * A) `dealId` com cliente — o cliente do negócio prevalece. CPF incompleto
 *    não bloqueia a proposta (Feature-062): a qualificação continua valendo
 *    para o contrato e para o cliente pronto, não para gerar a proposta.
 * B) `dealId` sem cliente — aceita se o contato do negócio tem nome.
 *    A proposta nasce com `clientId` nulo.
 * C) sem `dealId`, `clientId` presente — usa esse Client, mesmo incompleto.
 * D) nem `dealId` nem `clientId` — bloqueia.
 *
 * Devolve o `clientId` resolvido, ou `null` quando a proposta é do lead.
 */
export async function assertProposalQualification(input: {
  tenantId: string;
  space: string;
  dealId?: string | null;
  clientId?: string | null;
}): Promise<{ clientId: string | null }> {
  const { tenantId, space } = input;
  const dealId = input.dealId || null;
  const suppliedClientId = input.clientId || null;

  let resolvedClientId: string | null;

  if (dealId) {
    const deal = await prisma.deal.findFirst({
      where: { id: dealId, tenantId, space, deletedAt: null },
      select: { clientId: true, contactId: true },
    });
    if (!deal) throw new NotFoundError("Negócio não encontrado.");
    if (!deal.clientId) {
      if (suppliedClientId) {
        throw new BadRequestError(
          "O cliente informado não corresponde ao cliente vinculado a este negócio.",
        );
      }
      const contact = deal.contactId
        ? await prisma.crmContact.findFirst({
            where: {
              id: deal.contactId,
              tenantId,
              space,
              deletedAt: null,
            },
            select: { name: true },
          })
        : null;
      if (!contact?.name.trim()) {
        throw new BadRequestError(
          "Este negócio precisa de um contato com nome para gerar a proposta.",
        );
      }
      return { clientId: null };
    }
    if (suppliedClientId && suppliedClientId !== deal.clientId) {
      throw new BadRequestError(
        "O cliente informado não corresponde ao cliente vinculado a este negócio.",
      );
    }
    resolvedClientId = deal.clientId;
  } else if (suppliedClientId) {
    resolvedClientId = suppliedClientId;
  } else {
    throw new BadRequestError(
      "Não é possível gerar uma proposta sem cliente vinculado.",
    );
  }

  const client = await prisma.client.findFirst({
    where: { id: resolvedClientId, tenantId, space, deletedAt: null },
    select: { id: true },
  });
  if (!client) throw new NotFoundError("Cliente não encontrado.");

  return { clientId: resolvedClientId };
}

/**
 * Serializa a seleção de "Proposal atual" por Deal (PR 6, decisão 4) — só
 * chamada quando `dealId` está presente (uma proposta avulsa não tem
 * "irmãs" disputando o flag). Mesmo idioma de `acquireStageTransitionLock`
 * (`crm/repository.ts`): primeira instrução da transação, key namespaçada
 * por domínio+tenant+space+dealId.
 */
async function acquireProposalCurrentLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  dealId: string,
): Promise<void> {
  const key = `proposal-current:${tenantId}:${space}:${dealId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * Normaliza uma lista de possíveis `dealId` (origem/destino de uma
 * reatribuição) pra travar: remove `null`/`undefined`, deduplica, e
 * ORDENA deterministicamente (lexicográfico) — revisão final #261,
 * blocker 1. A ordem é o que evita deadlock: duas reatribuições opostas
 * (A→B e B→A) concorrentes sempre disputam as MESMAS 2 chaves na MESMA
 * ordem, então uma delas sempre consegue adquirir a 1ª lock e a outra
 * espera, nunca as duas ficam cada uma segurando uma chave esperando a
 * outra.
 */
function dealIdsToLock(...dealIds: (string | null | undefined)[]): string[] {
  return [...new Set(dealIds.filter((d): d is string => Boolean(d)))].sort();
}

/**
 * Adquire o `proposal-current` lock de cada dealId em `dealIds`, SEMPRE
 * na mesma ordem determinística (`dealIdsToLock`) — usar sempre que uma
 * operação precisar reconciliar `isCurrent` entre DOIS grupos (origem e
 * destino de uma reatribuição), nunca travando um de cada vez em ordens
 * diferentes entre chamadores.
 */
async function acquireProposalCurrentLocks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  dealIds: (string | null | undefined)[],
): Promise<void> {
  for (const dealId of dealIdsToLock(...dealIds)) {
    await acquireProposalCurrentLock(tx, tenantId, space, dealId);
  }
}

/**
 * Marca `proposalId` como a Proposal atual do Deal, desmarcando as demais
 * do MESMO `dealId` — no máximo uma `isCurrent: true` por Deal (mesmo
 * idioma de `PipelineStage.isInitial`). Chamar SEMPRE dentro de uma
 * transação que já adquiriu `acquireProposalCurrentLock` pro mesmo dealId.
 *
 * Hotfix final (concorrência de reatribuição): a marcação do ALVO é
 * escopada por `id`+`dealId`+`tenantId`+`space` (nunca só `id`) via
 * `updateMany`, exigindo `count === 1` — se a Proposal já não pertencer
 * mais a `dealId` no momento exato desta escrita (mudou de Deal entre o
 * chamador confirmar isso e este ponto), a marcação FALHA em vez de
 * aplicar `isCurrent: true` numa Proposal que já é de outro grupo. Como
 * isso roda dentro da MESMA transação, o `updateMany` de desmarcar as
 * irmãs acima também sofre rollback — nunca fica um Deal com todo mundo
 * desmarcado e ninguém promovido no lugar.
 */
async function setCurrentProposal(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  dealId: string,
  proposalId: string,
): Promise<void> {
  await tx.proposal.updateMany({
    where: {
      dealId,
      tenantId,
      space,
      id: { not: proposalId },
      deletedAt: null,
    },
    data: { isCurrent: false },
  });
  const claim = await tx.proposal.updateMany({
    where: { id: proposalId, dealId, tenantId, space, deletedAt: null },
    data: { isCurrent: true },
  });
  if (claim.count !== 1) {
    throw new BadRequestError(
      "Esta proposta não pertence mais ao negócio esperado — operação cancelada.",
    );
  }
}

/** Máximo de tentativas ao perseguir o `dealId` real de uma Proposal sob
 *  lock (ver `setProposalAsCurrent`) — reatribuição de `dealId` é uma ação
 *  administrativa rara, não um caminho quente; 3 tentativas é folga ampla
 *  pra uma corrida que só existe numa janela de milissegundos. */
const SET_CURRENT_MAX_LOCK_ATTEMPTS = 3;

/**
 * Promove `proposalId` a atual do SEU Deal quando ela virou ACCEPTED ou
 * COMPLETED (PR 6, decisão 3) — helper compartilhado entre `updateProposal`
 * (branch `becameAccepted`) e `completeProposalAfterSignature`, hotfix
 * final de concorrência: os dois caminhos capturavam `dealId` ANTES de
 * abrir a transação do lock, então uma reatribuição concorrente entre essa
 * leitura e o lock podia fazer a promoção acontecer sob o lock de um Deal
 * que a Proposal já não pertence mais.
 *
 * Fluxo (mesmo idioma de `setProposalAsCurrent`): lê o `dealId` atual →
 * adquire o lock desse Deal → relê a Proposal SOB o lock → se o `dealId`
 * mudou nesse meio-tempo, tenta de novo com o valor certo (até
 * `SET_CURRENT_MAX_LOCK_ATTEMPTS`) → confirma que o status ainda é
 * ACCEPTED/COMPLETED na releitura → `setCurrentProposal` (já escopado por
 * `id`+`dealId`, nunca corrompe outro grupo).
 *
 * Nunca lança pra fora — quem chama já trata isto como bookkeeping
 * secundário que não pode reverter ACCEPTED/COMPLETED/fatura/contrato já
 * efetivados; devolve `true` só quando realmente promoveu.
 */
async function promoteCanonicalProposalCurrent(input: {
  proposalId: string;
  tenantId: string;
  space: string;
}): Promise<boolean> {
  const { proposalId, tenantId, space } = input;
  try {
    const initial = await prisma.proposal.findFirst({
      where: { id: proposalId, tenantId, space, deletedAt: null },
      select: { dealId: true },
    });
    if (!initial?.dealId) return false;

    let dealIdToLock = initial.dealId;
    for (let attempt = 0; attempt < SET_CURRENT_MAX_LOCK_ATTEMPTS; attempt++) {
      const result = await prisma.$transaction(
        async (tx) => {
          await acquireProposalCurrentLock(tx, tenantId, space, dealIdToLock);

          const fresh = await tx.proposal.findFirst({
            where: { id: proposalId, tenantId, space, deletedAt: null },
          });
          if (!fresh?.dealId) return { done: true as const, promoted: false };
          if (fresh.dealId !== dealIdToLock) {
            return { done: false as const, retryWith: fresh.dealId };
          }
          if (fresh.status !== "ACCEPTED" && fresh.status !== "COMPLETED") {
            return { done: true as const, promoted: false };
          }

          await setCurrentProposal(
            tx,
            tenantId,
            space,
            fresh.dealId,
            proposalId,
          );
          return { done: true as const, promoted: true };
        },
        { timeout: 15_000 },
      );

      if (result.done) return result.promoted;
      dealIdToLock = result.retryWith;
    }
    return false;
  } catch {
    // Bookkeeping secundário — nunca propaga (ver docstring acima).
    return false;
  }
}

/**
 * Ação explícita "Definir como atual" (PR 6, decisão 9) — só deve aparecer
 * na UI quando há ambiguidade real (`deriveCanonicalProposal` devolveu
 * `ambiguous: true`): 2+ propostas não-terminais sem vencedora, ou dado
 * legado com múltiplas ACCEPTED/COMPLETED sem nenhuma flagada. Nunca
 * decide sozinha por status/data — só resolve manualmente um estado que a
 * derivação já não conseguiu resolver sozinha.
 *
 * Revisão final #260 (blocker 2): a UI só oferece o botão quando ambíguo,
 * mas a REGRA em si mora aqui, sob lock — nunca confia num snapshot lido
 * antes dele para `dealId`/`status`/`isCurrent`. `initial` abaixo serve só
 * pra achar QUAL dealId travar primeiro; toda decisão (ambiguidade, status
 * elegível, quem entra/sai do flag) usa a releitura `fresh` feita DENTRO
 * da transação, sob o lock.
 *
 * Corrida Deal A/Deal B (revisão final #260, item 3): se o `dealId` da
 * Proposal mudar entre a leitura inicial (sem lock) e o lock ser
 * adquirido — outra requisição reatribuiu a Proposal pra um Deal
 * diferente nesse meio-tempo — o lock que pegamos protege o GRUPO ERRADO
 * (o Deal antigo). Detectado comparando `fresh.dealId` com a chave que
 * travamos: se divergir, a transação não escreve nada e devolve o dealId
 * certo pra tentar de novo, agora travando o grupo que realmente importa.
 *
 * Candidato elegível (revisão final #261, blocker 2):
 * `getAmbiguityResolutionCandidates` decide quem pode ser escolhida —
 * MESMA função usada pela UI, nunca duas regras divergentes. Com 2+
 * ACCEPTED/COMPLETED legadas, só ACCEPTED/COMPLETED resolvem (escolher
 * uma DRAFT não mudaria nada: a canônica sempre vem de ACCEPTED/COMPLETED
 * quando existe). Com ambiguidade entre DRAFT/SENT/VIEWED, só essas
 * resolvem. REJECTED/EXPIRED/CANCELLED nunca são elegíveis.
 *
 * Validação pós-set: reconstrói o estado resultante e roda
 * `deriveCanonicalProposal` de novo, fail-closed se por algum motivo a
 * ambiguidade não tiver sido REALMENTE resolvida (`ambiguous` continua
 * `true`, ou a canônica não é a proposta escolhida).
 */
export async function setProposalAsCurrent(
  proposalId: string,
  spaceOverride?: SpaceId,
): Promise<ProposalDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const initial = await getProposal(proposalId, space);
  if (!initial) throw new NotFoundError("Proposta não encontrada");
  if (!initial.dealId) {
    throw new BadRequestError(
      "Esta proposta não está vinculada a um negócio — não há ambiguidade a resolver.",
    );
  }

  let dealIdToLock = initial.dealId;
  for (let attempt = 0; attempt < SET_CURRENT_MAX_LOCK_ATTEMPTS; attempt++) {
    const result = await prisma.$transaction(
      async (tx) => {
        await acquireProposalCurrentLock(
          tx,
          initial.tenantId,
          space,
          dealIdToLock,
        );

        const fresh = await tx.proposal.findFirst({
          where: {
            id: proposalId,
            tenantId: initial.tenantId,
            space,
            deletedAt: null,
          },
        });
        if (!fresh) throw new NotFoundError("Proposta não encontrada");
        if (!fresh.dealId) {
          throw new BadRequestError(
            "Esta proposta não está vinculada a um negócio — não há ambiguidade a resolver.",
          );
        }
        if (fresh.dealId !== dealIdToLock) {
          // O lock adquirido é do grupo ERRADO (dealId mudou concorrentemente
          // entre a leitura inicial e agora) — não decide nada sob um lock
          // que não protege o grupo certo, só sinaliza a chave real pra
          // tentar de novo.
          return { retryWith: fresh.dealId as string | null };
        }

        const siblings = await tx.proposal.findMany({
          where: {
            dealId: fresh.dealId,
            tenantId: initial.tenantId,
            space,
            deletedAt: null,
          },
          select: { id: true, status: true, isCurrent: true },
        });

        // Revisão final #261 (blocker 2): elegibilidade depende de QUAL
        // ambiguidade existe — 2+ ACCEPTED/COMPLETED legadas só se resolvem
        // escolhendo uma ACCEPTED/COMPLETED (uma DRAFT nunca venceria a
        // derivação mesmo virando `isCurrent`); ambiguidade entre
        // DRAFT/SENT/VIEWED só se resolve escolhendo uma delas.
        // REJECTED/EXPIRED/CANCELLED nunca são elegíveis em nenhum caso.
        // MESMA função usada pela UI pra decidir quando mostrar o botão —
        // nunca duas regras divergentes.
        const candidates = getAmbiguityResolutionCandidates(siblings);
        if (candidates.length === 0) {
          throw new BadRequestError(
            "Este negócio já possui uma proposta atual definida.",
          );
        }
        if (!candidates.some((c) => c.id === fresh.id)) {
          throw new BadRequestError(
            "Esta proposta não é uma candidata válida para resolver a ambiguidade deste negócio.",
          );
        }

        await setCurrentProposal(
          tx,
          initial.tenantId,
          space,
          fresh.dealId,
          fresh.id,
        );

        // Validação pós-set (revisão final #261, item 5): reconstrói o
        // estado resultante EM MEMÓRIA (sem outra query — `setCurrentProposal`
        // é determinístico: `fresh.id` vira `isCurrent: true`, todo o resto
        // do grupo vira `false`) e confirma que a ambiguidade foi REALMENTE
        // resolvida. Fail-closed: se por algum motivo não resolver
        // (não deveria ser possível dado o código acima, mas nunca confia
        // silenciosamente), aborta a transação inteira.
        const afterState = siblings.map((s) => ({
          ...s,
          isCurrent: s.id === fresh.id,
        }));
        const after = deriveCanonicalProposal(afterState);
        if (after.ambiguous || after.proposal?.id !== fresh.id) {
          throw new BadRequestError(
            "Não foi possível confirmar que a ambiguidade foi resolvida — tente novamente.",
          );
        }

        return { retryWith: null };
      },
      { timeout: 15_000 },
    );

    if (result.retryWith === null) {
      const updated = await getProposal(proposalId, space);
      return updated!;
    }
    if (!result.retryWith) {
      throw new BadRequestError(
        "Esta proposta não está mais vinculada a um negócio — não há ambiguidade a resolver.",
      );
    }
    dealIdToLock = result.retryWith;
  }
  throw new BadRequestError(
    "Não foi possível confirmar o negócio desta proposta — tente novamente.",
  );
}

/**
 * Deriva o `clientId` a partir do negócio (CRM) quando a proposta está
 * vinculada a um `dealId` — o cliente do negócio prevalece sobre um
 * `clientId` enviado à parte, mantendo os dois sempre consistentes.
 * `undefined` = nem `dealId` nem `clientId` foram tocados neste PATCH.
 */
async function resolveClientId(
  tenantId: string,
  space: string,
  input: { dealId?: string; clientId?: string },
): Promise<string | null | undefined> {
  if (input.dealId) {
    // Corrigido (PR 6, decisão 7): antes buscava o Deal sem tenantId/space
    // (`prisma.deal.findUnique({ where: { id } })`) e sem passar pelo gate
    // de qualificação — um PATCH podia re-vincular a Proposal a um Deal de
    // outro space/tenant, ou a um Client com cadastro incompleto,
    // silenciosamente. Agora usa o MESMO gate de criação, escopado.
    // CPF ausente não bloqueia (Feature-062).
    const { clientId } = await assertProposalQualification({
      tenantId,
      space,
      dealId: input.dealId,
      clientId: input.clientId,
    });
    return clientId;
  }
  // dealId === "" é um clear explícito (troca de Negócio pra Cliente
  // direto) — nesse caso o clientId enviado junto passa a valer, mesmo
  // que também vazio (undefined -> null, "sem cliente vinculado").
  if (input.dealId === "") {
    if (!input.clientId) return null;
    const { clientId } = await assertProposalQualification({
      tenantId,
      space,
      clientId: input.clientId,
    });
    return clientId;
  }
  if (input.clientId === undefined) return undefined; // nem dealId nem clientId tocados
  if (!input.clientId) return null; // clientId explicitamente limpo, sem dealId
  const { clientId } = await assertProposalQualification({
    tenantId,
    space,
    clientId: input.clientId,
  });
  return clientId;
}

function checklistDeliverables(
  checklist: unknown,
  fallback: ProposalDeliverable,
): ProposalDeliverable[] {
  if (!Array.isArray(checklist)) return [fallback];
  const items = checklist
    .map((item) => {
      if (!item || typeof item !== "object" || !("text" in item)) return null;
      const text = String(item.text).trim();
      return text ? { title: text } : null;
    })
    .filter((item): item is ProposalDeliverable => item !== null);
  return items.length ? items : [fallback];
}

/**
 * Monta os itens (snapshot) a partir das linhas enviadas pelo form — cada
 * linha referencia um Service/Combo real do catálogo do espaço (`refId`);
 * nome/descrição/preço/tipo vêm de lá, com override opcional de
 * price/description/billingType/quantity por linha (preço negociado). Ordem
 * das linhas é preservada; a MESMA linha (refId repetido) pode aparecer mais
 * de uma vez — cada uma vira um item independente (Fase 9: várias linhas de
 * serviço na mesma proposta, não só 1 serviço OU 1 combo).
 */
async function snapshot(
  lines: readonly ProposalItemLine[] | undefined,
  space: string,
): Promise<ProposalItem[]> {
  if (!lines || lines.length === 0) return [];

  const serviceIds = [
    ...new Set(lines.filter((l) => l.kind === "service").map((l) => l.refId)),
  ];
  const comboIds = [
    ...new Set(lines.filter((l) => l.kind === "combo").map((l) => l.refId)),
  ];
  const addonIds = [
    ...new Set(lines.filter((l) => l.kind === "addon").map((l) => l.refId)),
  ];

  const services = serviceIds.length
    ? await prisma.service.findMany({
        where: {
          id: { in: serviceIds },
          tenantId: TENANT_ID,
          space,
          deletedAt: null,
        },
        include: {
          externalAddons: {
            where: { saleMode: "INCLUDED", externalAddon: { active: true } },
            include: { externalAddon: true },
          },
        },
      })
    : [];
  const combos = comboIds.length
    ? await prisma.combo.findMany({
        where: {
          id: { in: comboIds },
          tenantId: TENANT_ID,
          space,
          deletedAt: null,
        },
        include: {
          externalAddons: {
            where: { saleMode: "INCLUDED", externalAddon: { active: true } },
            include: { externalAddon: true },
          },
          services: {
            include: {
              service: {
                select: {
                  id: true,
                  name: true,
                  description: true,
                  checklist: true,
                  externalAddons: {
                    where: {
                      saleMode: "INCLUDED",
                      externalAddon: { active: true },
                    },
                    include: { externalAddon: true },
                  },
                },
              },
            },
          },
        },
      })
    : [];
  const addons = addonIds.length
    ? await prisma.externalAddon.findMany({
        where: {
          id: { in: addonIds },
          tenantId: TENANT_ID,
          space,
          active: true,
        },
      })
    : [];
  const serviceById = new Map(services.map((s) => [s.id, s]));
  const comboById = new Map(combos.map((c) => [c.id, c]));
  const addonById = new Map(addons.map((addon) => [addon.id, addon]));

  const addonSnapshot = (
    link: {
      externalAddonId: string;
      saleMode: "INCLUDED" | "OPTIONAL";
      quantity: Prisma.Decimal;
      externalAddon: {
        commercialName: string;
        featureKey: string;
        saleBillingPeriod: "MONTHLY" | "YEARLY" | "ONE_TIME";
      };
    },
    sourceType: ProposalAddonSnapshot["sourceType"],
    sourceId: string,
  ): ProposalAddonSnapshot => ({
    externalAddonId: link.externalAddonId,
    commercialName: link.externalAddon.commercialName,
    featureKey: link.externalAddon.featureKey,
    sourceType,
    sourceId,
    saleMode: link.saleMode,
    quantity: Number(link.quantity),
    saleBillingPeriod: link.externalAddon.saleBillingPeriod,
  });

  const items: ProposalItem[] = [];
  for (const line of lines) {
    if (line.kind === "service") {
      const s = serviceById.get(line.refId);
      if (!s) {
        throw new BadRequestError(
          "Um dos serviços selecionados não foi encontrado neste espaço.",
        );
      }
      items.push({
        kind: "service",
        refId: s.id,
        name: s.name,
        price: line.price ?? Number(s.idealPrice ?? s.minPrice ?? 0),
        quantity: line.quantity ?? 1,
        description: line.description ?? s.description,
        recurrence: s.recurrence,
        billingType:
          line.billingType ??
          (s.type === "RECURRING" ? "RECURRING" : "ONE_TIME"),
        deliverables: checklistDeliverables(s.checklist, {
          title: s.name,
          description: s.description,
        }),
        includedAddons: s.externalAddons.map((link) =>
          addonSnapshot(link, "SERVICE", s.id),
        ),
      });
    } else if (line.kind === "combo") {
      const c = comboById.get(line.refId);
      if (!c) {
        throw new BadRequestError(
          "Um dos combos selecionados não foi encontrado neste espaço.",
        );
      }
      const includedAddons = [
        ...c.externalAddons.map((link) => addonSnapshot(link, "COMBO", c.id)),
        ...c.services.flatMap(({ service }) =>
          service.externalAddons.map((link) =>
            addonSnapshot(link, "SERVICE", service.id),
          ),
        ),
      ].filter(
        (addon, index, all) =>
          all.findIndex(
            (candidate) => candidate.featureKey === addon.featureKey,
          ) === index,
      );
      items.push({
        kind: "combo",
        refId: c.id,
        name: c.name,
        price: line.price ?? Number(c.idealPrice ?? c.minPrice ?? 0),
        quantity: line.quantity ?? 1,
        description: line.description ?? c.description,
        audience: c.audience,
        recurrence: c.recurrence,
        billingType:
          line.billingType ??
          (c.type === "RECURRING" ? "RECURRING" : "ONE_TIME"),
        setupPrice: c.setupPrice == null ? null : Number(c.setupPrice),
        deliverables: c.services.flatMap(({ service }) =>
          checklistDeliverables(service.checklist, {
            title: service.name,
            description: service.description,
          }),
        ),
        includedAddons,
      });
    } else {
      const addon = addonById.get(line.refId);
      if (!addon) {
        throw new BadRequestError(
          "Um dos recursos externos nao existe neste espaco ou esta inativo.",
        );
      }
      const salePrice = Number(addon.manualSalePrice ?? addon.suggestedPrice);
      items.push({
        kind: "addon",
        refId: addon.id,
        externalAddonId: addon.id,
        name: addon.commercialName,
        price: line.price ?? salePrice,
        quantity: line.quantity ?? 1,
        description: line.description ?? addon.description,
        billingType:
          line.billingType ??
          (addon.saleBillingPeriod === "ONE_TIME" ? "ONE_TIME" : "RECURRING"),
        featureKey: addon.featureKey,
        sourceType: "DIRECT",
        sourceId: addon.id,
        saleBillingPeriod: addon.saleBillingPeriod,
      });
    }
  }
  return items;
}

/** total = recorrente líquido quando há item recorrente, senão avulso
 *  líquido — generaliza o mesmo cálculo de 1 item pra N (ver
 *  splitProposalAmounts em ./status, fonte única do split). */
function computeTotal(
  items: ProposalItem[],
  discountPercent: number | null,
): number {
  const { recurringNet, setupNet, hasRecurring } = splitProposalAmounts(
    items,
    discountPercent,
  );
  return hasRecurring ? recurringNet : setupNet;
}

/** Data de hoje (YYYY-MM-DD) a partir dos componentes locais — evita o
 *  desvio de fuso de `toISOString()` (que converte pra UTC). */
function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Cadências válidas de cobrança recorrente do Financeiro (sem BIWEEKLY, que
 *  o Zod de `billingCadence` já nunca permite gravar aqui — só estreita o
 *  tipo pro TS, já que `ProposalDTO.billingCadence` herda o enum completo do
 *  Prisma). */
function toInvoiceCadence(
  cadence: Recurrence | null,
): "MONTHLY" | "QUARTERLY" | "SEMIANNUAL" | "YEARLY" | undefined {
  return cadence && cadence !== "BIWEEKLY" ? cadence : undefined;
}

/**
 * Sincroniza a proposta aprovada como receita no Financeiro — valor
 * congelado no momento da aprovação (mesmo princípio de `items`, que já é
 * um snapshot; não resincroniza se o total mudar depois). Idempotente POR
 * LINHA: não duplica uma linha (`RECURRING_FEE`/`SETUP`) que já existe pra
 * essa `proposalId`, mas cria a que ainda falta — reprocessar depois de uma
 * falha parcial (uma das duas linhas não foi criada) completa só o que
 * faltou, sem tocar na que já existe.
 *
 * Gera até dois lançamentos:
 * - Recorrente (se o item for recorrente): `proposal.total` já é o valor
 *   recorrente com o desconto aplicado (ver `computeTotal`, que só soma
 *   `item.price` — nunca `setupPrice` — e floora em 0), então o desconto já
 *   "abate o recorrente primeiro" de graça, sem recálculo. Vence hoje,
 *   materializa 1 ano cheio na cadência escolhida (`createInvoice`).
 * - Setup/avulso: taxa de entrada do combo (`setupPrice`), ou o valor cheio
 *   quando o item não é recorrente. O que sobrar de desconto além do
 *   recorrente abate o setup. Vence só no mês seguinte (nunca no mesmo mês
 *   do aceite).
 */
/**
 * Serializa chamadas concorrentes de sincronização de fatura para a MESMA
 * proposta (Fase 4.3C) — sem isso, duas chamadas simultâneas (aceite
 * concorrente, ou um aceite concorrendo com o retry de recuperação de falha
 * parcial) passam pela checagem de idempotência de `syncProposalInvoice`
 * antes de qualquer uma escrever, e cada uma cria fatura. Lock consultivo do
 * Postgres (`pg_advisory_xact_lock`): dura só a transação, sem precisar de
 * coluna nova nem mudar a assinatura de `createInvoice` — a segunda chamada
 * espera aqui até a primeira terminar (commit ou erro) e só então enxerga a
 * fatura já criada, saindo pela checagem de idempotência existente.
 */
async function withProposalInvoiceLock<T>(
  proposalId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${proposalId})::bigint)`;
      return fn(tx);
    },
    { timeout: 15_000 },
  );
}

/**
 * Hotfix pós-#283 (item 3/9, one-time): antes, `syncProposalInvoice`
 * confiava cegamente no `proposal: ProposalDTO` recebido — lido pelo
 * CHAMADOR antes de adquirir o lock. Um reconciliador que demora pra
 * chegar até aqui (ou uma corrida real ACCEPTED→CANCELLED) podia criar a
 * Invoice de uma Proposal que já não estava mais no status esperado.
 * Agora, dentro da MESMA transação/lock, trava a linha
 * (`SELECT ... FOR UPDATE`, mesmo idioma de `sendProposalByEmail`) e relê o
 * status fresco — só then chama `syncProposalInvoiceUnlocked` (que
 * continua usando o `proposal` snapshot só pros VALORES/itens já
 * congelados, nunca pra decidir se pode agir).
 *
 * `expectedStatus` é parametrizado (não fixo em "ACCEPTED") porque esta
 * função também é chamada por `syncInvoicesForSignedContract` — nesse
 * caminho a Proposal já foi movida pra COMPLETED (via
 * `completeProposalAfterSignature`) ANTES desta chamada, de propósito
 * (§ fluxo comercial); fixar em ACCEPTED quebraria a liberação de cobrança
 * do contrato assinado.
 */
async function syncProposalInvoice(
  proposal: ProposalDTO,
  userId?: string,
  contractId?: string,
  // Espaço da proposta — sem isso o createInvoice cai no getActiveSpaceId
  // (cookie), que no aceite PÚBLICO não existe → a fatura ia parar no espaço
  // padrão (marketing) mesmo para propostas de outro espaço. Passar explícito
  // garante que a fatura (e a liberação avulsa por ela) fica no espaço certo.
  space?: SpaceId,
  expectedStatus: ProposalStatus = "ACCEPTED",
): Promise<number> {
  const effectiveSpace: SpaceId =
    space ?? (isSpaceId(proposal.space) ? proposal.space : "marketing");
  let emailInvoiceId: string | null = null;
  let created = 0;
  // Resolvido antes da transação: dentro dela só se usa o client da própria tx.
  const timeZone = await operationTimeZoneSafe();
  try {
    created = await withProposalInvoiceLock(proposal.id, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Proposal" WHERE id = ${proposal.id} FOR UPDATE`;
      const fresh = await tx.proposal.findFirst({
        where: {
          id: proposal.id,
          tenantId: proposal.tenantId,
          space: effectiveSpace,
          deletedAt: null,
        },
        select: { status: true },
      });
      if (!fresh || fresh.status !== expectedStatus) {
        throw new ProposalNotInExpectedStatusError(expectedStatus);
      }
      const result = await syncProposalInvoiceUnlocked(
        tx,
        proposal,
        userId,
        contractId,
        effectiveSpace,
        expectedStatus === "ACCEPTED" ? "ACCEPTANCE" : "SIGNATURE",
        timeZone,
      );
      emailInvoiceId = result.createdInitialInvoiceId;
      return result.created;
    });
  } catch (err) {
    // O índice único parcial recusou: outra gravação (reconciliador, outra
    // aba) criou a cobrança inicial entre a releitura e o INSERT. A fatura
    // existe — o chamador a relê; nunca vira erro para o cliente.
    if (isUniqueViolation(err)) return 0;
    throw err;
  }

  if (emailInvoiceId) {
    await logCommercialEvent({
      tenantId: proposal.tenantId,
      space: effectiveSpace,
      dealId: proposal.dealId,
      type: "billing.initial_charge_created",
      message: `Cobrança inicial da proposta "${proposal.title}" criada.`,
      invoiceId: emailInvoiceId,
      proposalId: proposal.id,
      contractId,
      userId,
    });
    // Pós-commit e nunca lança: e-mail que falha vira pendência registrada
    // (billing.emission_failed), não desfaz proposta nem fatura.
    await sendInitialChargeEmailSafe({
      invoiceId: emailInvoiceId,
      proposalId: proposal.id,
      space: effectiveSpace,
      tenantId: proposal.tenantId,
    });
  }
  return created;
}

async function syncProposalInvoiceUnlocked(
  tx: Prisma.TransactionClient,
  proposal: ProposalDTO,
  userId: string | undefined,
  contractId: string | undefined,
  space: SpaceId,
  moment: "ACCEPTANCE" | "SIGNATURE",
  timeZone: string,
): Promise<{ created: number; createdInitialInvoiceId: string | null }> {
  // Valores SEMPRE do snapshot aceito (ProposalVersion da acceptedVersion),
  // nunca da proposta editável.
  const snapshot = await loadAcceptedBillingSnapshot(proposal, tx);
  // Valor cheio da mensalidade (a SÉRIE nunca herda desconto Pix) e o valor da
  // 1ª ocorrência quando o cliente escolheu Pix.
  const recurringCents = resolveRecurringAmountCents(snapshot, null);
  const recurringPixCents = resolveRecurringAmountCents(
    snapshot,
    proposal.paymentMethod,
  );
  const needsRecurringFee = recurringCents > 0;

  // Idempotência por LINHA, não por "existe alguma fatura da proposta": uma
  // falha isolada na criação de uma das linhas não pode bloquear pra sempre a
  // que falta. `Invoice.proposalId` é soft-FK (sem @relation) — escopo
  // tenant/space obrigatório.
  const existingLines = await tx.invoice.findMany({
    where: {
      tenantId: proposal.tenantId,
      space,
      proposalId: proposal.id,
      deletedAt: null,
    },
    select: { lineType: true, isInitialCharge: true },
  });
  const hasRecurringFee = existingLines.some(
    (i) => i.lineType === "RECURRING_FEE",
  );

  // Cobrança inicial (setup/entrada): nunca recorrente, vence em 3 dias.
  const initial = await createInitialChargeInvoicesTx(tx, {
    proposal,
    space,
    moment,
    timeZone,
    contractId,
    userId,
  });
  let created = initial.created;

  if (needsRecurringFee && !hasRecurringFee) {
    // A mensalidade segue no motor recorrente (D2). Só é "obrigação inicial"
    // (a que libera o Deal) quando NÃO há setup/entrada como cobrança inicial.
    const setupResolution = resolveInitialCharge(
      snapshot,
      proposal.paymentMethod,
      { now: new Date(), timeZone, title: proposal.title },
    );
    const setupIsInitial =
      setupResolution.kind === "INITIAL_CHARGE" &&
      existingLines
        .filter((i) => i.lineType === "SETUP")
        .every((i) => i.isInitialCharge);
    const cadence = toInvoiceCadence(proposal.billingCadence);
    // Desconto Pix só na ocorrência em que o Pix foi escolhido (a 1ª, aceite).
    // A série é criada com o valor CHEIO — cada ocorrência futura copia a
    // anterior — e só então a 1ª é rebaixada. Cadência anual: a semente é a
    // própria cauda da série (a próxima copiaria o valor com desconto), então
    // não há como descontar sem vazar para o ano seguinte: fica no valor cheio
    // até existir regra comercial explícita de desconto para toda a série.
    const discountSeed =
      recurringPixCents < recurringCents && monthsForCadence(cadence) < 12;
    const seed = await createInvoice(
      {
        type: "RECEIVABLE",
        description: proposal.title,
        amount: recurringCents / 100,
        dueDate: todayStr(),
        clientId: proposal.clientId ?? undefined,
        recurring: true,
        recurrenceCadence: cadence,
        proposalId: proposal.id,
        contractId,
        lineType: "RECURRING_FEE",
        isInitialCharge: !setupIsInitial,
      },
      userId,
      space,
    );
    if (discountSeed) {
      await prisma.invoice.update({
        where: { id: seed.id },
        data: { amount: new Prisma.Decimal(recurringPixCents).div(100) },
      });
    }
    created++;
  }

  return { created, createdInitialInvoiceId: initial.createdInitialInvoiceId };
}

/**
 * Gera as faturas de um contrato ASSINADO (implantação + recorrente), a
 * partir da proposta de origem. Devolve quantos lançamentos criou.
 *
 * Idempotente por linha (`RECURRING_FEE`/`SETUP`): duplo clique, replay de
 * webhook ou reprocessamento manual não duplicam uma linha já criada — e, se
 * uma falha anterior deixou só uma das duas linhas gravada, chamar de novo
 * cria exatamente a que faltou, sem tocar na existente.
 */
export async function syncInvoicesForSignedContract(
  proposalId: string,
  contractId: string,
  space: SpaceId,
  userId?: string,
): Promise<number> {
  const proposal = await getProposal(proposalId, space);
  if (!proposal) return 0;
  // A Proposal já foi movida ACCEPTED → COMPLETED por
  // `completeProposalAfterSignature` antes desta chamada (ver
  // `releaseBillingForSignedContract`) — expectedStatus reflete isso.
  return syncProposalInvoice(proposal, userId, contractId, space, "COMPLETED");
}

/**
 * ACEITA → CONCLUÍDA depois que o contrato é assinado. Idempotente: só
 * avança a partir de ACCEPTED, então reprocessar a assinatura não mexe numa
 * proposta já concluída (nem ressuscita uma cancelada).
 */
export async function completeProposalAfterSignature(
  proposalId: string,
  space: SpaceId,
  userId?: string,
): Promise<void> {
  const proposal = await getProposal(proposalId, space);
  if (!proposal) return;
  if (!canTransition(proposal.status, "COMPLETED")) return;

  await prisma.proposal.update({
    where: { id: proposalId },
    data: { status: "COMPLETED" },
  });
  if (proposal.dealId) {
    // PR 6 (decisão 3): COMPLETED é a continuação natural de ACCEPTED —
    // mesma consistência do flag `isCurrent` (ver updateProposal). O status
    // já está commitado como COMPLETED — `promoteCanonicalProposalCurrent`
    // nunca lança, então este bookkeeping secundário nunca pode impedir o
    // evento de conclusão de ser registrado. Hotfix final: usa o `dealId`
    // RELIDO sob o lock (nunca `proposal.dealId` capturado antes do
    // `prisma.proposal.update` de status acima), fechando a mesma janela
    // de reatribuição concorrente.
    await promoteCanonicalProposalCurrent({
      proposalId,
      tenantId: proposal.tenantId,
      space,
    });
  }
  await logCommercialEvent({
    space,
    type: "proposal.completed",
    message: `Proposta "${proposal.title}" concluída: contrato assinado e cobrança liberada.`,
    proposalId,
    userId,
  });
}

/** Alimenta rotas do painel autenticadas (`/api/painel/propostas`) — pode
 *  usar a projeção panel-only porque nunca serve a página pública. */
function proposalListWhere(
  space: string,
  filters: ProposalListFilters,
): Prisma.ProposalWhereInput {
  const where: Prisma.ProposalWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.status) where.status = filters.status;
  if (filters.dealId) where.dealId = filters.dealId;
  if (filters.q) {
    where.title = { contains: filters.q.trim(), mode: "insensitive" };
  }
  return where;
}

/** Página da lista (Feature-045.4: antes trazia todas as propostas). */
export async function listProposals(
  filters: ProposalListFilters = {},
): Promise<Paginated<ProposalPanelDTO>> {
  const space = await getActiveSpaceId();
  const where = proposalListWhere(space, filters);
  const { page, pageSize, skip, take } = pageArgs(
    filters.page,
    filters.pageSize,
  );
  const [rows, total] = await Promise.all([
    prisma.proposal.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: includeRelations,
      skip,
      take,
    }),
    prisma.proposal.count({ where }),
  ]);
  return {
    items: await attachBillingStatus(rows.map(toProposalPanelDTO), space),
    total,
    page,
    pageSize,
  };
}

/**
 * Indicadores da lista sobre TODAS as propostas do filtro (não só a página):
 * lê só as colunas pequenas que a regra usa — nada de itens nem snapshots.
 */
export async function getProposalListStats(
  filters: ProposalListFilters = {},
): Promise<ProposalListStats> {
  const space = await getActiveSpaceId();
  const rows = await prisma.proposal.findMany({
    where: proposalListWhere(space, filters),
    select: {
      id: true,
      status: true,
      isCurrent: true,
      dealId: true,
      total: true,
    },
  });
  return proposalListStats(rows.map((r) => ({ ...r, total: Number(r.total) })));
}

/**
 * Situação da cobrança inicial (da Invoice existente) e do contrato, em lote
 * (sem N+1), só para propostas aceitas/concluídas. A Proposal não ganha status
 * financeiro novo: o estado é lido da Invoice via `estadoCobranca`.
 */
async function attachBillingStatus(
  rows: ProposalPanelDTO[],
  space: SpaceId,
): Promise<ProposalPanelDTO[]> {
  const ids = rows
    .filter((p) => p.status === "ACCEPTED" || p.status === "COMPLETED")
    .map((p) => p.id);
  if (ids.length === 0) {
    return rows.map((p) => ({
      ...p,
      journeyLabel: proposalJourneyLabel({
        status: p.status,
        hasClient: Boolean(p.clientId),
        invoicePaid: false,
        registrationIssued: false,
        registrationCompleted: false,
        onboardingStarted: false,
      }),
    }));
  }
  const [invoices, contracts, registrations, tasks] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        tenantId: TENANT_ID,
        space,
        proposalId: { in: ids },
        isInitialCharge: true,
        type: "RECEIVABLE",
        deletedAt: null,
      },
      select: {
        proposalId: true,
        status: true,
        amount: true,
        dueDate: true,
        chargeSentAt: true,
        chargeError: true,
      },
    }),
    prisma.contract.findMany({
      where: {
        tenantId: TENANT_ID,
        space,
        proposalId: { in: ids },
        deletedAt: null,
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, proposalId: true, status: true },
    }),
    prisma.proposalRegistration.findMany({
      where: { tenantId: TENANT_ID, space, proposalId: { in: ids } },
      select: { proposalId: true, completedAt: true },
    }),
    prisma.task.findMany({
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        proposalId: { in: ids },
      },
      select: { proposalId: true },
    }),
  ]);
  const today = startOfOperationDayUtc(
    new Date(),
    await operationTimeZoneSafe(),
  );
  return rows.map((p) => {
    const registration = registrations.find((r) => r.proposalId === p.id);
    const journeyLabel = proposalJourneyLabel({
      status: p.status,
      hasClient: Boolean(p.clientId),
      invoicePaid: invoices.some(
        (i) => i.proposalId === p.id && i.status === "PAID",
      ),
      registrationIssued: Boolean(registration),
      registrationCompleted: Boolean(registration?.completedAt),
      onboardingStarted: tasks.some((t) => t.proposalId === p.id),
    });
    if (!ids.includes(p.id)) return { ...p, journeyLabel };
    const own = invoices.filter((i) => i.proposalId === p.id);
    const states = own.map((i) =>
      initialChargeStateOf(
        estadoCobranca(i),
        i.status === "PENDING" && i.dueDate < today,
      ),
    );
    const pending = own
      .filter((i) => i.status === "PENDING")
      .map((i) => i.dueDate.getTime());
    const contract = contracts.find((c) => c.proposalId === p.id);
    const billingStatus: ProposalBillingStatus = {
      initialCharge: {
        state: worstInitialChargeState(states),
        amount: own.length
          ? own.reduce((sum, i) => sum + Number(i.amount), 0)
          : null,
        dueDate: pending.length
          ? new Date(Math.min(...pending)).toISOString()
          : null,
      },
      contractStatus: contract
        ? contract.status === "CANCELLED_BY_EXPIRATION"
          ? "CANCELLED"
          : contract.status
        : null,
    };
    return { ...p, billingStatus, journeyLabel };
  });
}

/** Alimenta a página do painel (`/dashboard/propostas/[id]`) e as demais
 *  rotas autenticadas — pode usar a projeção panel-only pelo mesmo motivo
 *  de `listProposals`. */
/** Proposta + situação da cobrança inicial/assinatura — só para o painel. */
export async function getProposalWithBillingStatus(
  id: string,
  spaceOverride?: SpaceId,
): Promise<ProposalPanelDTO | null> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const proposal = await getProposal(id, space);
  if (!proposal) return null;
  const [withStatus] = await attachBillingStatus([proposal], space);
  return withStatus;
}

export async function getProposal(
  id: string,
  spaceOverride?: SpaceId,
): Promise<ProposalPanelDTO | null> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const p = await prisma.proposal.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeRelations,
  });
  return p ? toProposalPanelDTO(p) : null;
}

export async function createProposal(
  input: ProposalCreateInput,
  userId?: string,
): Promise<ProposalDTO> {
  const space = await getActiveSpaceId();
  const items = await snapshot(input.items, space);
  const total = computeTotal(items, input.discount ?? null);
  // Resolução única do clientId canônico (revisão de PR — antes disso,
  // `resolveClientId` e `assertProposalQualification` calculavam o mesmo
  // valor por caminhos separados: sem conflito real davam o mesmo resultado,
  // mas eram duas implementações divergentes). Usa os campos CRUS do input
  // (dealId/clientId) pra detectar um conflito real entre os dois; o valor
  // devolvido é o único usado daqui pra frente — bloqueio financeiro,
  // qualificação (já resolvida dentro da própria chamada) e persistência.
  const { clientId } = await assertProposalQualification({
    tenantId: TENANT_ID,
    space,
    dealId: input.dealId,
    clientId: input.clientId,
  });
  await assertClientNotBlocked(clientId);
  assertBillingPlanState({
    billingPlanVersion: input.billingPlanVersion,
    contractTermMonths: input.contractTermMonths,
    recurringCadenceMonths: input.recurringCadenceMonths,
    setupInstallmentCount: input.setupInstallmentCount,
    setupInstallmentCadenceMonths: input.setupInstallmentCadenceMonths,
    commercialTermsSnapshot: input.commercialTermsSnapshot,
    items,
    discountPercent: input.discount,
  });

  const dealId = input.dealId || null;
  // PR 6 (decisão 4): a 1ª Proposal de um Deal vira automaticamente a
  // atual (isCurrent); uma 2ª+ criada pra um Deal que já tem uma NÃO vira
  // atual sozinha (decisão 5 — nunca decide por "criada mais recente").
  // Serializado por advisory lock por Deal pra duas criações concorrentes
  // pro MESMO dealId novo nunca ambas se declararem "a primeira".
  let recoveryReset = false;
  const p = await prisma.$transaction(
    async (tx) => {
      if (dealId) {
        await acquireProposalCurrentLock(tx, TENANT_ID, space, dealId);
        // Hotfix final PR 8 (item 4): o sinal de recuperação (esta
        // Proposal nova) e o reinício da janela de recuperação do Deal
        // precisam commitar JUNTOS, sob o MESMO lock de stage do Deal —
        // nunca em dois passos separados. Em dois passos, uma corrida
        // real existe: esta Proposal já commitou, mas se o sweep
        // automático de LOST pegar o lock do Deal ANTES do reset rodar,
        // ele vê o deadline ainda vencido e perde o negócio mesmo a
        // recuperação já tendo, na prática, acontecido. Ordem de locks
        // proposal-current → stage-transition — nenhum caminho hoje
        // adquire os dois na ordem inversa (auditado no hotfix final).
        await acquireStageTransitionLock(tx, TENANT_ID, space, dealId);
        recoveryReset = await resetProposalRecoveryDeadlineWithinLock(
          tx,
          dealId,
          TENANT_ID,
          space,
        );
      }
      const created = await tx.proposal.create({
        data: {
          tenantId: TENANT_ID,
          space,
          clientId,
          dealId,
          shareToken: randomUUID(),
          title: input.title,
          items: items as unknown as Prisma.InputJsonValue,
          discount: input.discount ?? null,
          billingCadence: input.billingCadence ?? null,
          billingPlanVersion: input.billingPlanVersion ?? null,
          contractTermMonths: input.contractTermMonths ?? null,
          recurringCadenceMonths: input.recurringCadenceMonths ?? null,
          setupInstallmentCount: input.setupInstallmentCount ?? null,
          setupInstallmentCadenceMonths:
            input.setupInstallmentCadenceMonths ?? null,
          ...(input.commercialTermsSnapshot != null
            ? {
                commercialTermsSnapshot:
                  input.commercialTermsSnapshot as Prisma.InputJsonValue,
              }
            : {}),
          total,
          status: input.status ?? "DRAFT",
          // Validade padrão de 7 dias, já preenchida — e editável antes do
          // envio (updateProposal aceita `validUntil`).
          validUntil: input.validUntil
            ? new Date(input.validUntil)
            : defaultValidUntil(),
          notes: input.notes ?? null,
          createdById: userId ?? null,
        },
        include: includeRelations,
      });
      if (dealId) {
        const othersCount = await tx.proposal.count({
          where: {
            dealId,
            tenantId: TENANT_ID,
            space,
            deletedAt: null,
            id: { not: created.id },
          },
        });
        if (othersCount === 0) {
          await setCurrentProposal(tx, TENANT_ID, space, dealId, created.id);
          return { ...created, isCurrent: true };
        }
      }
      return created;
    },
    { timeout: 15_000 },
  );
  const dto = toProposalDTO(p);
  await recordVersion(dto, userId);
  if (dto.dealId) {
    await logCommercialEvent({
      tenantId: dto.tenantId,
      space,
      dealId: dto.dealId,
      proposalId: dto.id,
      type: "deal.proposal_generated",
      message: `Proposta "${dto.title}" gerada.`,
      userId,
    });
    // PR 8 (item 8-A) / hotfix final (item 4): o reset em si já commitou
    // ATOMICAMENTE com a criação da Proposal, dentro da MESMA transação
    // (ver acima) — aqui só loga o evento (best-effort, pós-commit, como
    // todo `logCommercialEvent` deste módulo; o DADO que o cron lê pra
    // decidir LOST já está seguro desde o commit da transação).
    if (recoveryReset) {
      await logCommercialEvent({
        tenantId: dto.tenantId,
        space,
        type: "deal.recovery_window_reset",
        message:
          "Sinal de recuperação recebido — janela de renegociação reiniciada (+7 dias).",
        dealId: dto.dealId,
      });
    }
  }
  return dto;
}

/** Auditoria do aceite público (§13) — nunca vem de payload JSON externo,
 *  só é preenchida internamente por acceptOrDeclineProposal. */
export interface ProposalAcceptAudit {
  acceptedAt: Date;
  acceptedIp: string | null;
  acceptedUserAgent: string | null;
  acceptedVersion: number;
  paymentMethod: string | null;
}

/**
 * Cascata disparada quando uma Proposal vira ACCEPTED (extraído de
 * `updateProposal` — mesmo bloco, mesma ordem, comportamento idêntico):
 * notifica automação, registra o evento, e gera contrato (recorrente/híbrido)
 * ou sincroniza a fatura avulsa. Devolve a pendência do contrato (e-mail
 * ausente, falha de envio) a mostrar a quem chamou, ou `undefined` quando não
 * há nada a avisar.
 *
 * NÃO promove o cliente a Ativo nem marca o Deal como ganho — ACCEPTED não é
 * mais o gatilho disso (Client Activation/Conversion, Fase 9-PR2): o avulso
 * ativa/ganha só depois do pagamento confirmado
 * (advanceDealAfterInitialChargeSettled, chamado no settle da cobrança); o
 * recorrente ativa na assinatura do contrato
 * (contratos/repository.promoteClientOnContractSignature) e ganha só depois
 * satisfeita a obrigação inicial.
 */
async function handleProposalAccepted(
  dto: ProposalDTO,
  space: SpaceId,
  userId?: string,
): Promise<string | undefined> {
  await notifyProposalEvent(PROPOSAL_ACCEPTED_AUTOMATION_TYPE, space, dto);
  await logCommercialEvent({
    tenantId: dto.tenantId,
    space,
    dealId: dto.dealId,
    type: "proposal.accepted",
    message: `Proposta "${dto.title}" aceita pelo cliente.`,
    proposalId: dto.id,
    metadata: {
      acceptedAt: dto.acceptedAt,
      paymentMethod: dto.paymentMethod,
    },
    userId,
  });

  // O aceite é fato comercial e NUNCA depende da cobrança (nem do gateway):
  // se criar a cobrança/contrato falhar, a proposta segue ACCEPTED, o erro vira
  // pendência operacional registrada e o reconciliador (cron horário) ou o
  // próximo acesso à página repara. O cliente não é mandado aceitar de novo.
  let outcome: ArtifactOutcome;
  try {
    outcome = await ensureAcceptedProposalArtifacts(dto, space, userId);
  } catch (err) {
    await logCommercialEvent({
      tenantId: dto.tenantId,
      space,
      dealId: dto.dealId,
      type: "billing.emission_failed",
      message:
        "Proposta aceita, mas a cobrança inicial não pôde ser gerada agora: " +
        ((err as Error).message ?? "erro desconhecido") +
        " O sistema tenta de novo automaticamente.",
      proposalId: dto.id,
      userId,
    });
    try {
      await logError({
        scope: "financeiro",
        action: "initial-charge",
        error: err,
        message: `Proposta ${dto.id} aceita, mas a cobrança inicial não foi gerada.`,
        space,
        metadata: { proposalId: dto.id },
      });
    } catch {
      // logError não pode propagar por cima do aceite já efetivado.
    }
    return "A cobrança inicial ainda não foi gerada e será refeita automaticamente.";
  }
  if (outcome.kind === "created") return outcome.warning;
  if (outcome.kind === "unresolved") return outcome.reason;
  return undefined;
}

/**
 * Hotfix pós-#283 (item 6): resultado explícito do artifact-claim — antes
 * um warning sem Contract virava `repaired:true` (mascarava ausência
 * persistente do artefato). Semântica:
 * - `created`: o artefato foi REALMENTE criado por esta chamada
 *   (`warning` opcional: Contract criado mas e-mail falhou, por exemplo).
 * - `existing`: o artefato já existia (outra chamada/reconciliador venceu).
 * - `unresolved`: a Proposal segue ACCEPTED, mas o artefato obrigatório
 *   continua faltando por dado inválido/falha esperada (sem e-mail válido,
 *   sem CPF/CNPJ, erro na criação da Invoice).
 * - `not_applicable`: a Proposal deixou de estar ACCEPTED (cancelada,
 *   deletada, outro tenant/space) entre a seleção e o claim.
 */
export type ArtifactOutcome =
  | { kind: "created"; warning?: string }
  | { kind: "existing" }
  | { kind: "unresolved"; reason: string }
  | { kind: "not_applicable" };

/**
 * Hotfix PR9C (item 2/5) — extraído de `handleProposalAccepted` pra virar
 * reentrante: recebe uma Proposal que JÁ está ACCEPTED e garante o artefato
 * obrigatório (Contract recorrente, ou Invoice avulsa one-time) sem NUNCA
 * alterar o status da Proposal nem repetir a automação/evento de aceite
 * (`notifyProposalEvent`/`proposal.accepted` continuam só em
 * `handleProposalAccepted`, na transição real). Chamar de novo pra uma
 * Proposal cujo artefato já existe é sempre um no-op seguro — é isso que
 * torna o pós-aceite reparável por retry manual (`acceptOrDeclineProposal`)
 * ou pelo reconciliador em lote (`comercial/reconciliacao.ts`).
 *
 * Hotfix pós-#283 (item 3): nenhuma checagem de "já existe?" feita AQUI
 * (fora de lock) é usada como autoridade — `generateAndSendContractForAccepted`
 * (via `createContractWithOutcome`) e `syncProposalInvoice` fazem a própria
 * releitura fresca DENTRO do mecanismo que serializa a criação, então esta
 * função só delega e traduz o resultado.
 */
export async function ensureAcceptedProposalArtifacts(
  dto: ProposalDTO,
  space: SpaceId,
  userId?: string,
): Promise<ArtifactOutcome> {
  // Proposta SEM NENHUM item recorrente é AVULSA (decisão 2026-07-23): não
  // gera contrato — só a cobrança inicial. O serviço é liberado (e as tarefas
  // de atividade criadas) quando essa cobrança é paga online no prazo, no
  // settle do webhook de pagamento. Se QUALQUER item for recorrente/híbrido,
  // a proposta inteira segue com contrato (Fase 9: mistura recorrente +
  // avulso na mesma proposta — os itens avulsos entram como setup/linha do
  // contrato, nunca como Invoice avulsa separada; ver splitProposalAmounts).
  const recurring = hasAnyRecurringItem(dto.items);

  if (recurring) {
    // Recorrente/híbrido: gera e envia o contrato. NENHUMA fatura nasce
    // aqui — a cobrança só é liberada na assinatura (ver
    // contratos/repository.releaseBillingForSignedContract). Antes desta
    // regra, o aceite já criava as faturas de implantação/mensalidade, e o
    // cliente podia ser cobrado sem nunca ter assinado nada.
    return generateAndSendContractForAccepted(dto, space, userId);
  }

  try {
    const created = await syncProposalInvoice(dto, userId, undefined, space);
    return created > 0 ? { kind: "created" } : { kind: "existing" };
  } catch (err) {
    if (err instanceof ProposalNotInExpectedStatusError) {
      return { kind: "not_applicable" };
    }
    // Falha genuína de dados/negócio (ex.: `createInvoice` lançando) —
    // propaga, preservando o comportamento já testado desde a Fase 4.3B: a
    // transição real de aceite (`handleProposalAccepted`, via
    // `updateProposal`/`acceptOrDeclineProposal`) precisa REJEITAR pra
    // avisar o chamador; é o retry manual (mesmo link, ver o bloco
    // ONE_TIME de `acceptOrDeclineProposal`) que repara depois. O
    // reconciliador em lote tem seu próprio try/catch (`comercial/
    // reconciliacao.ts`) e conta isso como `failed`.
    throw err;
  }
}

/**
 * Condição de "ainda no prazo" para o claim de status da resposta pública,
 * avaliada no instante da escrita: quem checou a validade antes pode chegar
 * ao `updateMany` depois de o último dia terminar.
 */
function stillValidWhere(
  validityTimeZone: string | undefined,
): Prisma.ProposalWhereInput {
  if (!validityTimeZone) return {};
  return {
    OR: [
      { validUntil: null },
      { validUntil: { gte: minValidUntilAt(new Date(), validityTimeZone) } },
    ],
  };
}

/**
 * true quando `input` tenta MUDAR algum campo financeiro de uma proposta já
 * aceita. Compara com o valor gravado; campo ausente ou igual não conta.
 */
function changesFrozenFinancialTerms(
  existing: ProposalDTO,
  input: ProposalUpdateInput,
): boolean {
  if (input.items !== undefined) return true; // re-seleção de itens/preços
  const differs = (a: unknown, b: unknown) =>
    JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
  return (
    (input.discount !== undefined &&
      differs(input.discount, existing.discount)) ||
    (input.billingCadence !== undefined &&
      differs(input.billingCadence, existing.billingCadence)) ||
    (input.billingPlanVersion !== undefined &&
      differs(input.billingPlanVersion, existing.billingPlanVersion)) ||
    (input.contractTermMonths !== undefined &&
      differs(input.contractTermMonths, existing.contractTermMonths)) ||
    (input.recurringCadenceMonths !== undefined &&
      differs(input.recurringCadenceMonths, existing.recurringCadenceMonths)) ||
    (input.setupInstallmentCount !== undefined &&
      differs(input.setupInstallmentCount, existing.setupInstallmentCount)) ||
    (input.setupInstallmentCadenceMonths !== undefined &&
      differs(
        input.setupInstallmentCadenceMonths,
        existing.setupInstallmentCadenceMonths,
      )) ||
    (input.commercialTermsSnapshot !== undefined &&
      differs(input.commercialTermsSnapshot, existing.commercialTermsSnapshot))
  );
}

export async function updateProposal(
  id: string,
  input: ProposalUpdateInput,
  userId?: string,
  spaceOverride?: SpaceId,
  auditData?: ProposalAcceptAudit,
  /** Fuso da empresa; quando informado, a mudança de status só grava se a
   *  proposta ainda estiver no prazo (aceite/recusa pública). */
  validityTimeZone?: string,
): Promise<ProposalDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const existing = await getProposal(id, space);
  if (!existing) throw new NotFoundError("Proposta não encontrada");

  // Hotfix PR9C (item 1): o PATCH genérico do painel historicamente
  // conseguia escrever ACCEPTED a partir de QUALQUER status — inclusive
  // terminais, onde reabrir pra ACCEPTED reprocessaria cobrança/contrato de
  // uma proposta morta. Bloqueia só as 4 origens terminais listadas pelo
  // hotfix (REJECTED/EXPIRED/CANCELLED/COMPLETED) — de propósito NÃO usa o
  // `canTransition` genérico aqui: esse continua reservado aos fluxos
  // público/semi-automático (ver docstring de status.ts) e já exclui DRAFT,
  // que é uma origem administrativa legítima e testada (ex.: aceite direto
  // pelo painel sem passar por SENT). Nenhuma outra correção administrativa
  // de status é restringida por este guard.
  const BLOCKED_SOURCES_FOR_ACCEPTED: ProposalStatus[] = [
    "REJECTED",
    "EXPIRED",
    "CANCELLED",
    "COMPLETED",
  ];
  if (
    input.status === "ACCEPTED" &&
    BLOCKED_SOURCES_FOR_ACCEPTED.includes(existing.status)
  ) {
    throw new BadRequestError(
      "Esta proposta não pode ser marcada como aceita a partir do status atual.",
    );
  }

  // Proposta aceita não muda de condição financeira (FIX.12): itens, preço,
  // desconto, setup, entrada, recorrência e condições comerciais ficam
  // congelados no que o cliente aceitou. Mudar exige nova proposta/versão —
  // nunca alteração silenciosa por admin. Só se bloqueia o que MUDA de fato
  // (reenviar o mesmo valor é inofensivo); título/notas/vínculos seguem livres.
  if (
    (existing.status === "ACCEPTED" || existing.status === "COMPLETED") &&
    changesFrozenFinancialTerms(existing, input)
  ) {
    throw new BadRequestError(
      "Proposta aceita não pode ter itens, valores ou condições financeiras alterados. Crie uma nova proposta.",
    );
  }

  // Resposta pública (`validityTimeZone` só vem de `acceptOrDeclineProposal`):
  // `existing` é relido aqui, depois da checagem de transição de quem chamou.
  // Se uma resposta concorrente já commitou nesse intervalo, o claim abaixo
  // (`status: existing.status`) casaria com o status já respondido:
  // ACCEPTED→ACCEPTED regravaria a trilha do 1º aceite (data, IP, user agent,
  // versão, forma de pagamento) e ACCEPTED→REJECTED desfaria o aceite.
  if (
    validityTimeZone !== undefined &&
    input.status !== undefined &&
    !canTransition(existing.status, input.status)
  ) {
    throw new BadRequestError(
      "Esta proposta já foi respondida ou alterada por outra requisição. Recarregue e tente novamente.",
    );
  }

  // Aceite público grava a versão que o cliente viu (`acceptedVersion`). Se a
  // proposta foi editada depois (mudança material sobe `version`), aceitar
  // agora registraria um preço que ele nunca viu na tela. O claim abaixo
  // também exige essa versão — fecha a janela entre esta leitura e a escrita.
  if (auditData && existing.version !== auditData.acceptedVersion) {
    throw new BadRequestError(PROPOSAL_UPDATED_MESSAGE);
  }

  // PR 6 (achado do revisor automático, item P2): reatribuir `dealId` por
  // PATCH carregava o `isCurrent` antigo pro Deal de destino sem reconciliar
  // nenhum dos dois grupos — podia deixar o destino com 2 propostas
  // `isCurrent` (ambíguo) e a origem sem nenhuma. `newDealId` normaliza
  // igual ao resto da função (`"" `→ null); `dealIdChanging` só é true
  // quando o PATCH realmente muda o vínculo (nunca em edições que não
  // tocam `dealId`).
  const newDealId =
    input.dealId === undefined ? undefined : input.dealId || null;
  const dealIdChanging =
    newDealId !== undefined && newDealId !== existing.dealId;

  // Re-snapshot dos itens só quando a seleção é enviada.
  const reselect = input.items !== undefined;
  const items = reselect ? await snapshot(input.items, space) : existing.items;

  const discount =
    input.discount !== undefined ? input.discount : existing.discount;
  const total = computeTotal(items, discount ?? null);
  const clientId = await resolveClientId(TENANT_ID, space, input);

  const billingPlanVersion =
    input.billingPlanVersion !== undefined
      ? input.billingPlanVersion
      : existing.billingPlanVersion;
  const contractTermMonths =
    input.contractTermMonths !== undefined
      ? input.contractTermMonths
      : existing.contractTermMonths;
  const recurringCadenceMonths =
    input.recurringCadenceMonths !== undefined
      ? input.recurringCadenceMonths
      : existing.recurringCadenceMonths;
  const setupInstallmentCount =
    input.setupInstallmentCount !== undefined
      ? input.setupInstallmentCount
      : existing.setupInstallmentCount;
  const setupInstallmentCadenceMonths =
    input.setupInstallmentCadenceMonths !== undefined
      ? input.setupInstallmentCadenceMonths
      : existing.setupInstallmentCadenceMonths;
  const commercialTermsSnapshot =
    input.commercialTermsSnapshot !== undefined
      ? input.commercialTermsSnapshot
      : existing.commercialTermsSnapshot;
  assertBillingPlanState({
    billingPlanVersion,
    contractTermMonths,
    recurringCadenceMonths,
    setupInstallmentCount,
    setupInstallmentCadenceMonths,
    commercialTermsSnapshot,
    items,
    discountPercent: discount,
  });

  // Mudança relevante (itens ou desconto) cria uma nova versão (§24).
  const billingPlanChange =
    input.billingPlanVersion !== undefined ||
    input.contractTermMonths !== undefined ||
    input.recurringCadenceMonths !== undefined ||
    input.setupInstallmentCount !== undefined ||
    input.setupInstallmentCadenceMonths !== undefined ||
    input.commercialTermsSnapshot !== undefined;
  const materialChange =
    reselect || input.discount !== undefined || billingPlanChange;
  const reopenSentV2 =
    materialChange &&
    billingPlanVersion === 2 &&
    input.status === undefined &&
    ["SENT", "VIEWED"].includes(existing.status);

  const data: Prisma.ProposalUncheckedUpdateInput = {
    total,
    items: items as unknown as Prisma.InputJsonValue,
    ...(materialChange ? { version: existing.version + 1 } : {}),
    ...(reopenSentV2 ? { status: "DRAFT", shareToken: randomUUID() } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(clientId !== undefined ? { clientId } : {}),
    ...(input.dealId !== undefined ? { dealId: input.dealId || null } : {}),
    // PR 6: qualquer mudança REAL de dealId nunca carrega `isCurrent` de um
    // grupo pro outro — zera aqui; se o destino for um Deal novo e ficar
    // sozinha lá, o bloco depois da escrita principal promove de volta.
    ...(dealIdChanging ? { isCurrent: false } : {}),
    ...(input.discount !== undefined ? { discount: input.discount } : {}),
    ...(input.billingCadence !== undefined
      ? { billingCadence: input.billingCadence ?? null }
      : {}),
    ...(input.billingPlanVersion !== undefined
      ? { billingPlanVersion: input.billingPlanVersion }
      : {}),
    ...(input.contractTermMonths !== undefined
      ? { contractTermMonths: input.contractTermMonths }
      : {}),
    ...(input.recurringCadenceMonths !== undefined
      ? { recurringCadenceMonths: input.recurringCadenceMonths }
      : {}),
    ...(input.setupInstallmentCount !== undefined
      ? { setupInstallmentCount: input.setupInstallmentCount }
      : {}),
    ...(input.setupInstallmentCadenceMonths !== undefined
      ? {
          setupInstallmentCadenceMonths: input.setupInstallmentCadenceMonths,
        }
      : {}),
    ...(input.commercialTermsSnapshot !== undefined
      ? {
          commercialTermsSnapshot:
            input.commercialTermsSnapshot === null
              ? Prisma.DbNull
              : (input.commercialTermsSnapshot as Prisma.InputJsonValue),
        }
      : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.validUntil !== undefined
      ? { validUntil: input.validUntil ? new Date(input.validUntil) : null }
      : {}),
    ...(auditData
      ? {
          acceptedAt: auditData.acceptedAt,
          acceptedIp: auditData.acceptedIp,
          acceptedUserAgent: auditData.acceptedUserAgent,
          acceptedVersion: auditData.acceptedVersion,
          paymentMethod: auditData.paymentMethod,
        }
      : {}),
  };

  // Escrita condicional quando o status muda (Fase 4.3B — fecha a corrida de
  // aceites/respostas concorrentes): a atualização só aplica se o status
  // ainda for o que foi lido em `existing`. Postgres serializa updates
  // concorrentes na mesma linha — só uma chamada pode "vencer" essa condição;
  // a outra recebe count 0 e sabe, sem re-ler nada, que perdeu a corrida,
  // sem nunca chegar a rodar o bloco de efeitos colaterais (fatura/contrato)
  // abaixo mais de uma vez. Fora do caso de mudança de status, o update
  // continua incondicional (nenhuma mudança de comportamento).
  //
  // Revisão final #261 (blocker 1): quando `dealIdChanging`, a escrita
  // principal E a reconciliação de `isCurrent` no destino acontecem DENTRO
  // da MESMA transação que segura os locks de origem+destino — nunca lock
  // adquirido e escrita feita depois, fora dele. Isso serializa esta
  // reatribuição contra `setProposalAsCurrent`/`createProposal` disputando
  // os MESMOS grupos (ver `dealIdsToLock` pra ordem anti-deadlock).
  let p: ProposalWithRelations;
  let promotedAtDestination = false;
  if (dealIdChanging) {
    p = await prisma.$transaction(
      async (tx) => {
        await acquireProposalCurrentLocks(tx, TENANT_ID, space, [
          existing.dealId,
          newDealId,
        ]);

        // Hotfix final (concorrência de reatribuição): `existing.dealId` foi
        // lido ANTES da transação — outra requisição pode ter reatribuído
        // esta Proposal pra um Deal diferente nesse meio-tempo. Se isso
        // aconteceu, os locks que acabamos de adquirir (baseados na
        // origem/destino ORIGINAIS) não protegem mais o grupo real — nunca
        // escreve nesse caso. Diferente de `setProposalAsCurrent`, esta é
        // uma reatribuição administrativa explícita ("mover ESTA proposta
        // de A pra B"), não uma resolução de ambiguidade insensível a qual
        // grupo ela está — por isso falha e deixa quem chamou recarregar e
        // decidir de novo, em vez de perseguir a origem nova automaticamente.
        const freshOrigin = await tx.proposal.findFirst({
          where: { id, tenantId: TENANT_ID, space, deletedAt: null },
          select: { dealId: true },
        });
        if (!freshOrigin) {
          throw new NotFoundError("Proposta não encontrada");
        }
        if (freshOrigin.dealId !== existing.dealId) {
          throw new BadRequestError(
            "Esta proposta foi alterada por outra requisição. Recarregue e tente novamente.",
          );
        }

        let updated: ProposalWithRelations;
        if (input.status !== undefined) {
          const claim = await tx.proposal.updateMany({
            where: {
              id,
              status: existing.status,
              ...stillValidWhere(validityTimeZone),
              ...(auditData ? { version: auditData.acceptedVersion } : {}),
            },
            data,
          });
          if (claim.count === 0) {
            throw new BadRequestError(
              "Esta proposta já foi respondida ou alterada por outra requisição. Recarregue e tente novamente.",
            );
          }
          updated = await tx.proposal.findUniqueOrThrow({
            where: { id },
            include: includeRelations,
          });
        } else {
          updated = await tx.proposal.update({
            where: { id },
            data,
            include: includeRelations,
          });
        }

        if (newDealId) {
          // Acabou de ser vinculada a um Deal novo (zerada em `data` acima)
          // — se essa é a ÚNICA proposta desse Deal, promove a atual (mesmo
          // idioma de `createProposal`), sob o MESMO lock que acabou de
          // escrever o vínculo — nunca uma 2ª transação separada depois.
          const othersCount = await tx.proposal.count({
            where: {
              dealId: newDealId,
              tenantId: TENANT_ID,
              space,
              deletedAt: null,
              id: { not: id },
            },
          });
          if (othersCount === 0) {
            await setCurrentProposal(tx, TENANT_ID, space, newDealId, id);
            promotedAtDestination = true;
          }
        }
        return updated;
      },
      { timeout: 15_000 },
    );
  } else if (input.status !== undefined) {
    const claim = await prisma.proposal.updateMany({
      where: {
        id,
        status: existing.status,
        ...stillValidWhere(validityTimeZone),
        ...(auditData ? { version: auditData.acceptedVersion } : {}),
      },
      data,
    });
    if (claim.count === 0) {
      throw new BadRequestError(
        "Esta proposta já foi respondida ou alterada por outra requisição. Recarregue e tente novamente.",
      );
    }
    p = await prisma.proposal.findUniqueOrThrow({
      where: { id },
      include: includeRelations,
    });
  } else {
    p = await prisma.proposal.update({
      where: { id },
      data,
      include: includeRelations,
    });
  }
  const dto = toProposalDTO(p);
  if (promotedAtDestination) dto.isCurrent = true;
  if (materialChange) await recordVersion(dto, userId);

  // Revisão final PR #266 (blocker 2, achado ao testar o row lock de
  // `sendProposalByEmail`): `input.status !== undefined` é essencial aqui —
  // sem isso, um PATCH que nem toca `status` (ex.: só `title`), ao ficar
  // preso esperando o row lock de outra transação que TAMBÉM está prestes a
  // gravar SENT, relia de `existing` (lido ANTES de esperar) pra "DRAFT" e
  // de `dto` (lido DEPOIS de esperar, já vendo o SENT alheio) pra "SENT" —
  // e concluía, errado, que ELE causou a transição, disparando
  // `createProposalFollowUps` uma 2ª vez pro mesmo proposalId/sequence
  // (violação de unique constraint) e relogando `proposal.sent`. Amarrar à
  // intenção EXPLÍCITA desta chamada (`input.status === "SENT"`) garante
  // que só quem realmente pediu a transição roda o efeito colateral.
  const becameSent =
    input.status === "SENT" &&
    existing.status !== "SENT" &&
    dto.status === "SENT";
  if (becameSent) {
    // Hotfix final PR 7 ("unificar side effects do update SENT"): antes
    // duplicava aqui só `createProposalFollowUps`+`logCommercialEvent`,
    // deixando de fora `freezeSentVersion`/`advanceDealOnProposalSent` —
    // um comportamento DIFERENTE de `sendProposal`/`markSentByShareToken`/
    // `sendProposalByEmail` pro MESMO evento de negócio ("esta Proposal
    // acabou de ser enviada"). O `<select>` de status do painel é só mais
    // um caminho que pode vencer essa transição — usa o MESMO helper
    // compartilhado, nunca uma cópia parcial da lógica.
    await runProposalSentSideEffects(dto, userId);
  }

  // Mesmo motivo do `becameSent` acima (blocker 2): só reage a uma
  // transição que ESTA chamada pediu de propósito.
  if (
    input.status !== undefined &&
    existing.status !== dto.status &&
    ["ACCEPTED", "REJECTED", "CANCELLED", "EXPIRED"].includes(dto.status)
  ) {
    await cancelProposalFollowUps({
      proposalId: dto.id,
      reason: `proposta ${dto.status.toLowerCase()}`,
      userId,
    });
    if (dto.status === "REJECTED" || dto.status === "CANCELLED") {
      await logCommercialEvent({
        tenantId: dto.tenantId,
        space,
        dealId: dto.dealId,
        proposalId: dto.id,
        type:
          dto.status === "REJECTED"
            ? "proposal.rejected"
            : "proposal.cancelled",
        message:
          dto.status === "REJECTED"
            ? `Proposta "${dto.title}" recusada.`
            : `Proposta "${dto.title}" cancelada.`,
        userId,
      });
    }
  }

  // Mesmo motivo do `becameSent` acima (blocker 2): só reage a uma
  // transição que ESTA chamada pediu de propósito.
  const becameAccepted =
    input.status === "ACCEPTED" &&
    existing.status !== "ACCEPTED" &&
    dto.status === "ACCEPTED";
  if (becameAccepted && dto.dealId) {
    // PR 6 (decisão 3): ACCEPTED também vira `isCurrent` — a derivação
    // (deriveCanonicalProposal) já faz ACCEPTED vencer sempre, mas manter
    // o flag consistente evita depender só da derivação em quem futuramente
    // ler `isCurrent` direto. O aceite em si JÁ está commitado como ACCEPTED
    // neste ponto — `promoteCanonicalProposalCurrent` nunca lança (ver sua
    // docstring), então este bookkeeping secundário nunca pode impedir
    // `handleProposalAccepted` de gerar a fatura/contrato do aceite público
    // já efetivado pelo cliente. Hotfix final: usa o `dealId` RELIDO sob o
    // lock (nunca `dto.dealId` capturado antes), fechando a janela em que
    // uma reatribuição concorrente move esta Proposal pra outro Deal entre
    // o aceite commitar e este ponto.
    const promoted = await promoteCanonicalProposalCurrent({
      proposalId: dto.id,
      tenantId: dto.tenantId,
      space,
    });
    if (promoted) dto.isCurrent = true; // reflete o side effect acima no objeto devolvido
  }
  const contractWarning = becameAccepted
    ? await handleProposalAccepted(dto, space, userId)
    : undefined;

  return contractWarning ? { ...dto, contractWarning } : dto;
}

/**
 * Gera e envia o contrato de uma proposta recém-aceita.
 *
 * Hotfix pós-#283 (item 5/6/7): antes retornava só `string | undefined`
 * (aviso legível ou sucesso mudo), o que não dava pra distinguir "não criei
 * nada" de "criei mas o e-mail falhou" — item 6/7 exige exatamente essa
 * distinção pra contabilizar o reconciliador certo (`unresolved` nunca pode
 * virar `repaired:true`) e pra decidir se pode enviar o e-mail (item 5: só
 * a chamada que REALMENTE criou o Contract pode enviar — reenviar pra um
 * Contract que já existia é papel exclusivo do botão "Reenviar" do painel).
 *
 * Nunca lança: o aceite é uma ação do cliente na página pública e sempre se
 * completa. O que falha aqui vira pendência registrada na trilha, para a
 * equipe resolver — e, sem contrato assinado, o portão de cobrança garante
 * que nada é cobrado nesse meio tempo.
 */
async function generateAndSendContractForAccepted(
  proposal: ProposalDTO,
  space: SpaceId,
  userId?: string,
): Promise<ArtifactOutcome> {
  // E-mail é pré-requisito: é por ele que o contrato vai. Sem e-mail válido o
  // contrato NÃO é gerado — gerar um documento que ninguém recebe só criaria
  // um contrato órfão contando prazo de 48h contra o cliente.
  if (!proposal.clientId) {
    const message =
      "Proposta de lead sem cliente: o contrato fica para depois do cadastro complementar.";
    await logCommercialEvent({
      space,
      type: "contract.generation_blocked",
      message,
      proposalId: proposal.id,
      userId,
    });
    return { kind: "unresolved", reason: message };
  }

  const client = await getClient(proposal.clientId, space);
  if (!isValidContractEmail(client?.email)) {
    const message =
      "Cliente sem e-mail válido cadastrado: o contrato não foi gerado nem enviado. Cadastre ou corrija o e-mail do cliente e gere o contrato pela aba Contratos.";
    // Hotfix PR9D (PII): nunca persistir o e-mail do cliente na timeline
    // comercial — a mensagem já diz o suficiente ("sem e-mail válido") sem
    // guardar o endereço em si; `clientId` já é o bastante pra quem for
    // investigar abrir o cadastro do cliente.
    await logCommercialEvent({
      space,
      type: "contract.generation_blocked",
      message,
      proposalId: proposal.id,
      metadata: { clientId: proposal.clientId },
      userId,
    });
    return { kind: "unresolved", reason: message };
  }

  let contractId: string;
  let created: boolean;
  try {
    const outcome = await createContractWithOutcome(
      {
        proposalId: proposal.id,
        duration: toInvoiceCadence(proposal.billingCadence) ?? "YEARLY",
        startDate: todayStr(),
        autoRenew: true,
      },
      userId,
      space,
    );
    contractId = outcome.contract.id;
    created = outcome.created;
  } catch (err) {
    // A Proposal deixou de estar ACCEPTED ENTRE a seleção do reconciliador
    // e o claim do artefato (a mesma releitura sob lock de
    // `createContractWithOutcome` detectou isso) — não é dado inválido, é a
    // Proposal ter saído do estado que justificava o reparo. Nunca
    // registra `contract.generation_blocked` pra isso (não é uma falha
    // real, é a corrida terminando do jeito certo).
    if (err instanceof ProposalNotInExpectedStatusError) {
      return { kind: "not_applicable" };
    }
    // Dados internos incompletos (ex.: CPF/CNPJ do cliente ainda sem
    // cadastro) são comuns nesse momento — a equipe completa e gera
    // manualmente depois.
    const message = `Não foi possível gerar o contrato automaticamente: ${(err as Error).message} Gere o contrato pela aba Contratos após corrigir.`;
    await logCommercialEvent({
      space,
      type: "contract.generation_blocked",
      message,
      proposalId: proposal.id,
      userId,
    });
    return { kind: "unresolved", reason: message };
  }

  if (!created) {
    // O Contract já existia — outra chamada/reconciliador venceu a corrida
    // antes desta. NUNCA reenvia o e-mail aqui (item 5): reenvio deliberado
    // é só via o botão "Reenviar" do painel.
    return { kind: "existing" };
  }

  const result = await sendContract(contractId, {
    userId,
    spaceOverride: space,
  }).catch((err) => ({
    sent: false as const,
    error: (err as Error).message,
  }));
  if (!result.sent) {
    // O contrato EXISTE e continua na aba de Contratos com link pra copiar e
    // botão de reenviar — falha de e-mail não apaga documento gerado, e o
    // artefato em si foi criado com sucesso (repaired:true).
    return {
      kind: "created",
      warning: `Contrato gerado, mas o e-mail não foi enviado: ${result.error ?? "erro no envio"} Use "Copiar link" ou "Reenviar" na aba Contratos.`,
    };
  }
  return { kind: "created" };
}

export async function softDeleteProposal(id: string): Promise<void> {
  const existing = await getProposal(id);
  if (!existing) throw new NotFoundError("Proposta não encontrada");
  await prisma.proposal.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/** Garante o token persistente necessário para compartilhar propostas
 *  antigas — alimenta `PropostaDetail.tsx` (painel autenticado), pode usar a
 *  projeção panel-only pelo mesmo motivo de `getProposal`. */
export async function ensureProposalShareToken(
  id: string,
): Promise<ProposalPanelDTO> {
  const existing = await getProposal(id);
  if (!existing) throw new NotFoundError("Proposta não encontrada");
  if (existing.shareToken) return existing;

  const p = await prisma.proposal.update({
    where: { id },
    data: { shareToken: randomUUID() },
    include: includeRelations,
  });
  return toProposalPanelDTO(p);
}

/** Busca pública: o token aleatório é a única credencial do link digital. */
export async function getProposalByShareToken(
  shareToken: string,
): Promise<ProposalDTO | null> {
  const p = await prisma.proposal.findFirst({
    where: { shareToken, tenantId: TENANT_ID, deletedAt: null },
    include: includeRelations,
  });
  return p ? toProposalDTO(p) : null;
}

/**
 * Serializa toda transição DRAFT → SENT de UMA Proposal — usada por
 * `sendProposal`, `markSentByShareToken` E `sendProposalByEmail` (revisão
 * final PR #266, blocker 3): os 3 caminhos competem pelo MESMO recurso
 * ("virar SENT pela primeira vez") e precisam da MESMA chave de lock pra se
 * enfileirarem entre si — sem isso, 2 caminhos diferentes (ex.: admin clica
 * "Enviar" no painel enquanto o cliente abre o link público no mesmo
 * instante) podiam os dois se considerar "quem enviou primeiro" e cada um
 * rodar `runProposalSentSideEffects` (follow-up/evento duplicados).
 */
async function acquireProposalSendLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  proposalId: string,
): Promise<void> {
  const key = `proposal-send:${tenantId}:${space}:${proposalId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * Único caminho que grava a transição DRAFT → SENT de fato (revisão final
 * PR #266, blocker 3) — `updateMany` com `status: "DRAFT"` no WHERE é o
 * claim: só quem conseguir `count === 1` é responsável por devolver o DTO já
 * SENT e disparar `runProposalSentSideEffects`. Quem perde a corrida
 * (`count === 0`, a proposta já não estava mais DRAFT quando esta instrução
 * rodou) relê o estado atual e NÃO repete os efeitos. Chamar sempre dentro
 * de uma transação que já adquiriu `acquireProposalSendLock` pro mesmo id.
 */
async function claimProposalSent(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  proposalId: string,
): Promise<boolean> {
  const claim = await tx.proposal.updateMany({
    where: {
      id: proposalId,
      tenantId,
      space,
      status: "DRAFT",
      deletedAt: null,
    },
    data: { status: "SENT" },
  });
  return claim.count === 1;
}

/**
 * Cálculo do timeout da transação que efetivamente manda o e-mail
 * (`sendProposalByEmail`, revisão final PR #266, blocker 6): o transporter
 * SMTP não usa pool (`sender.ts`) — cada `sendMail()` abre a própria
 * conexão — então, no PIOR caso, uma única chamada paga os 3 timeouts do
 * transporter em sequência: `connectionTimeout` (8s) + `greetingTimeout`
 * (8s) + `socketTimeout` (15s) = 31s. `ensureEmailTransportReady` (chamado
 * ANTES de abrir a transação) tira o `transporter.verify()` do caminho
 * crítico — sem isso, a 1ª chamada de cada processo pagaria
 * connectionTimeout+greetingTimeout MAIS UMA VEZ só pra verificar, antes
 * mesmo do `sendMail()` em si começar. Somamos ~9s de folga pro advisory
 * lock + `SELECT ... FOR UPDATE` + as poucas queries desta transação
 * (sub-segundo em operação normal, mas podem esperar fila do pool de
 * conexões do Prisma sob carga): 31s + 9s = 40s.
 */
const SEND_PROPOSAL_EMAIL_LOCK_TIMEOUT_MS = 40_000;

/**
 * Timeout dos DEMAIS chamadores do MESMO lock `proposal-send` (hoje só
 * `sendProposal` — `markSentByShareToken` usa lock NÃO-bloqueante, ver
 * abaixo) — revisão final PR #267 (P2, "timeout dos shared lock callers"):
 * antes usavam 15s fixos, mas podem ficar presos atrás de um
 * `sendProposalByEmail` real em andamento, que pode segurar o lock pela
 * duração inteira de `SEND_PROPOSAL_EMAIL_LOCK_TIMEOUT_MS`. Um timeout
 * MENOR que a região crítica que se pode ter que esperar derruba a
 * transação com um erro de timeout LEGÍTIMO (não um bug) só por má
 * calibragem — por isso deriva do mesmo valor, nunca um número solto.
 */
const PROPOSAL_SEND_LOCK_WAIT_TIMEOUT_MS =
  SEND_PROPOSAL_EMAIL_LOCK_TIMEOUT_MS + 5_000;

/** Transiciona DRAFT → SENT ao abrir o link público (idempotente).
 *
 *  Revisão final PR #267 (P2): usa `pg_try_advisory_xact_lock`
 *  (NÃO-bloqueante) em vez do `pg_advisory_xact_lock` comum usado por
 *  `sendProposal`/`sendProposalByEmail` — a página pública NUNCA deve ficar
 *  presa esperando até `SEND_PROPOSAL_EMAIL_LOCK_TIMEOUT_MS` (até 40s) atrás
 *  de um envio por e-mail em andamento pra esta MESMA Proposal. Se o lock já
 *  estiver ocupado, devolve `null` (equivalente a "nada mudou agora") sem
 *  tentar escrever nada — o e-mail em andamento é quem decide o resultado
 *  final, e a próxima carga da página (ou um F5) já observa o commit dele.
 *  Nunca deixa a Proposal presa em DRAFT por engano: o e-mail em andamento,
 *  ao terminar, grava SENT normalmente por conta própria. */
export type MarkSentByShareTokenOutcome =
  | { kind: "transitioned"; proposal: ProposalDTO }
  | { kind: "current"; proposal: ProposalDTO }
  | { kind: "busy" }
  | { kind: "not_applicable" };

/**
 * Versão detalhada de `markSentByShareToken` (hotfix final PR 7, item 3:
 * "não confundir busy com not found") — o `null` genérico do wrapper legado
 * não deixa a página pública distinguir "lock ocupado, tente de novo
 * automaticamente" de "nada a fazer" (não encontrada, ou já não é mais
 * DRAFT desde antes desta chamada nem virou nada agora). O union devolve:
 * - `transitioned`: esta chamada fez DRAFT → SENT agora (efeitos disparados).
 * - `current`: nada mudou por esta chamada, mas eis o estado atual (ex.:
 *   quando conseguimos o lock mas outra transação já tinha commitado a
 *   transição um instante antes).
 * - `busy`: lock ocupado por um envio em andamento — quem chama decide o
 *   que fazer (a página pública renderiza um estado de espera e re-tenta).
 * - `not_applicable`: proposta não encontrada, ou (raríssimo) sumiu entre a
 *   1ª leitura e a tentativa de lock.
 *
 * Nunca segura a página pública: usa `pg_try_advisory_xact_lock`
 * (NÃO-bloqueante) — se o lock já estiver ocupado por um envio por e-mail
 * em andamento pra esta MESMA Proposal, devolve `busy` imediatamente, sem
 * esperar até `SEND_PROPOSAL_EMAIL_LOCK_TIMEOUT_MS` (até 40s). O e-mail em
 * andamento é quem decide o resultado final — a próxima tentativa (ver
 * `ProposalPreparing`, que faz `router.refresh()` a cada ~1s) observa o
 * commit dele.
 */
export async function markSentByShareTokenDetailed(
  shareToken: string,
): Promise<MarkSentByShareTokenOutcome> {
  const found = await prisma.proposal.findFirst({
    where: { shareToken, tenantId: TENANT_ID, deletedAt: null },
    select: { id: true, space: true, status: true },
  });
  if (!found || found.status !== "DRAFT") {
    return { kind: "not_applicable" };
  }
  const space = found.space as SpaceId;

  const outcome = await prisma.$transaction(
    async (tx) => {
      const key = `proposal-send:${TENANT_ID}:${space}:${found.id}`;
      const lockRows = await tx.$queryRaw<
        { locked: boolean }[]
      >`SELECT pg_try_advisory_xact_lock(hashtext(${key})::bigint) AS locked`;
      if (!lockRows[0]?.locked) {
        // Lock ocupado (envio por e-mail em andamento pra esta Proposal) —
        // não espera, não tenta claim nenhum.
        return { kind: "busy" as const };
      }

      const fresh = await tx.proposal.findFirst({
        where: { id: found.id, tenantId: TENANT_ID, space, deletedAt: null },
        include: includeRelations,
      });
      if (!fresh) return { kind: "not_applicable" as const };
      if (fresh.status !== "DRAFT") {
        return { kind: "current" as const, proposal: toProposalDTO(fresh) };
      }
      validatedBillingPlanForProposal(toProposalDTO(fresh));

      // Hotfix final PR 7 ("preservar resultado do claim SENT"): o
      // advisory try-lock desta função NÃO bloqueia um escritor que nunca
      // tenta adquiri-lo — o `<select>` de status do painel/admin
      // (`updateProposal` com `input.status` explícito) faz seu próprio
      // compare-and-swap direto na linha, sem passar por este lock. Isso
      // significa que, entre a leitura de `fresh.status === "DRAFT"` acima
      // e este claim, uma chamada concorrente a `updateProposal` pode ter
      // vencido a corrida e já commitado `SENT` sozinha — o `updateMany`
      // condicional de `claimProposalSent` reflete isso com `count === 0`.
      // Nunca assumir que O ESTADO FINAL ser SENT prova que ESTA chamada
      // foi quem causou a transição: só quem realmente ganhou o claim roda
      // `runProposalSentSideEffects` — repetir o efeito colateral pra uma
      // transição que já rodou os seus próprios (via `updateProposal`)
      // duplicaria follow-up (unique constraint) e o evento `proposal.sent`.
      const claimed = await claimProposalSent(tx, TENANT_ID, space, found.id);
      const after = await tx.proposal.findFirst({
        where: { id: found.id, tenantId: TENANT_ID, space, deletedAt: null },
        include: includeRelations,
      });
      return claimed
        ? { kind: "transitioned" as const, proposal: toProposalDTO(after!) }
        : { kind: "current" as const, proposal: toProposalDTO(after!) };
    },
    { timeout: 15_000 },
  );

  if (outcome.kind === "transitioned") {
    await runProposalSentSideEffects(outcome.proposal, undefined, {
      message: `Proposta "${outcome.proposal.title}" enviada por link público.`,
    });
  }
  return outcome;
}

/** Transiciona DRAFT → SENT ao abrir o link público (idempotente).
 *
 *  Wrapper legado (hotfix final PR 7, item 3) — nunca quebra os callers
 *  existentes que só precisam de `ProposalDTO | null`: `busy` e
 *  `not_applicable` colapsam em `null`, igual ao comportamento anterior. A
 *  página pública, que PRECISA distinguir "ocupado" pra decidir re-tentar,
 *  usa `markSentByShareTokenDetailed` diretamente. */
export async function markSentByShareToken(
  shareToken: string,
): Promise<ProposalDTO | null> {
  const outcome = await markSentByShareTokenDetailed(shareToken);
  return outcome.kind === "transitioned" || outcome.kind === "current"
    ? outcome.proposal
    : null;
}

/**
 * Efeitos colaterais de UMA transição DRAFT→SENT bem-sucedida — extraído
 * (PR 7) pra ser compartilhado entre `sendProposal` (ação direta do
 * painel/machine, nunca muda), `markSentByShareToken` (abertura do link
 * público) e `sendProposalByEmail` (que precisa do MESMO comportamento
 * depois de confirmar que o e-mail saiu). Chamar SEMPRE depois que
 * `status: "SENT"` já está commitado — `freezeSentVersion`/
 * `createProposalFollowUps`/`advanceDealOnProposalSent` fazem as próprias
 * leituras via o client global do Prisma, então precisam ver o commit.
 * `options.message` permite manter o texto de evento distinto de cada
 * origem (ex.: "enviada por link público") sem duplicar o restante da
 * lógica.
 */
async function runProposalSentSideEffects(
  dto: ProposalDTO,
  userId?: string,
  options: { message?: string } = {},
): Promise<void> {
  await freezeSentVersion(dto, userId);
  await createProposalFollowUps(dto.id, { userId });
  await logCommercialEvent({
    tenantId: dto.tenantId,
    space: dto.space,
    dealId: dto.dealId,
    proposalId: dto.id,
    type: "proposal.sent",
    message: options.message ?? `Proposta "${dto.title}" enviada.`,
    userId,
  });
  if (dto.dealId) {
    // PR 6 (§11/§12): efeito colateral secundário — nunca derruba o envio
    // já concluído da proposta em si.
    try {
      await advanceDealOnProposalSent(
        dto.dealId,
        dto.tenantId,
        dto.space,
        dto.id,
      );
    } catch {
      // engolido de propósito — ver comentário acima.
    }
  }
}

/** Transiciona DRAFT → SENT explicitamente (ação intencional do admin ou da
 *  rota machine/N8N, distinta dos efeitos colaterais de abrir/copiar o
 *  link). No-op se a proposta já não estiver em DRAFT.
 *
 *  Revisão final PR #266 (blocker 3): agora roda sob o MESMO lock/claim de
 *  `markSentByShareToken`/`sendProposalByEmail` — 2 chamadas concorrentes
 *  (ou uma concorrendo com a abertura do link público) nunca rodam
 *  `runProposalSentSideEffects` mais de uma vez pra mesma Proposal.
 *
 *  Revisão final PR #267 (P2): timeout derivado de
 *  `PROPOSAL_SEND_LOCK_WAIT_TIMEOUT_MS` — esta chamada pode ficar presa
 *  atrás de um `sendProposalByEmail` real em andamento, então o teto nunca
 *  pode ser menor que a região crítica que ele pode segurar. */
export async function sendProposal(
  id: string,
  spaceOverride?: SpaceId,
  userId?: string,
): Promise<ProposalDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());

  const outcome = await prisma.$transaction(
    async (tx) => {
      await acquireProposalSendLock(tx, TENANT_ID, space, id);

      const fresh = await tx.proposal.findFirst({
        where: { id, tenantId: TENANT_ID, space, deletedAt: null },
        include: includeRelations,
      });
      if (!fresh) throw new NotFoundError("Proposta não encontrada");
      const dto = toProposalDTO(fresh);
      if (!canTransition(dto.status, "SENT")) {
        return { dto, becameSent: false as const };
      }
      validatedBillingPlanForProposal(dto);

      const claimed = await claimProposalSent(tx, TENANT_ID, space, id);
      const after = await tx.proposal.findFirst({
        where: { id, tenantId: TENANT_ID, space, deletedAt: null },
        include: includeRelations,
      });
      return { dto: toProposalDTO(after!), becameSent: claimed };
    },
    { timeout: PROPOSAL_SEND_LOCK_WAIT_TIMEOUT_MS },
  );

  if (outcome.becameSent) {
    await runProposalSentSideEffects(outcome.dto, userId);
  }
  return outcome.dto;
}

/** Link público da proposta — mesmo idioma de `buildContractLink`
 *  (`contratos/repository.ts`): só `NEXT_PUBLIC_BASE_URL`, nunca
 *  `Host`/`X-Forwarded-Host` da requisição. */
export function buildProposalLink(token: string): string {
  return `${emailAssetBaseUrl()}/proposta/${token}`;
}

/** Mesma base de `buildProposalLink`, exportada em separado porque as URLs
 *  de logo (co-branding do e-mail) não são um "link da proposta". */
function emailAssetBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ||
    "https://leadforgedigital.com.br"
  );
}

/** Mensagem sempre devolvida pela API/painel quando o SMTP falha (revisão
 *  final PR #266, blocker 8) — o erro real do Nodemailer (pode conter
 *  host/porta/usuário/detalhes de autenticação do provedor de e-mail) já é
 *  logado server-side dentro do próprio `sendEmail()` (`console.error` em
 *  `sender.ts`); nunca sai desta função pra fora. */
const PROPOSAL_EMAIL_SEND_ERROR =
  "Não foi possível enviar o e-mail. Tente novamente.";

/**
 * Existe já um "1º e-mail confirmado pelo SMTP" pra esta Proposal? Revisão
 * final PR #267 ("diferenciar email de send não-email") — `status` sozinho
 * NÃO distingue "virou SENT porque um e-mail de verdade saiu" de "virou
 * SENT pelo link público/WhatsApp/`/enviar` cru/machine-N8N, sem nenhum
 * e-mail". Chamar sempre dentro da transação de envio, sob o mesmo
 * lock/row lock — a checagem faz parte da decisão atômica de mandar (ou
 * não) o e-mail.
 */
async function hasProposalEmailSentMarker(
  tx: Prisma.TransactionClient,
  tenantId: string,
  proposalId: string,
): Promise<boolean> {
  const marker = await tx.commercialFlowEvent.findFirst({
    where: { tenantId, proposalId, type: "proposal.email_sent" },
    select: { id: true },
  });
  return marker !== null;
}

/**
 * Grava o marcador `proposal.email_sent` DENTRO da mesma transação do envio
 * (revisão final PR #267) — nunca via `logCommercialEvent` (que usa o
 * client global do Prisma, fora da transação): a existência deste evento
 * PRECISA ser atômica com o sucesso do SMTP que ela representa, porque
 * outra chamada concorrente/posterior usa exatamente essa existência (sob
 * o mesmo lock) pra decidir se está diante de um reenvio de verdade ou do
 * 1º e-mail. Risco residual aceito (sem outbox): se o processo/Postgres
 * cair ANTES do commit desta transação, nem o marcador nem SENT persistem
 * — uma nova tentativa trata como 1º envio de novo, mesma limitação já
 * documentada em `sendProposalByEmail`. Sem e-mail/CPF/CNPJ/telefone na
 * mensagem.
 */
async function recordProposalEmailSentMarker(
  tx: Prisma.TransactionClient,
  dto: ProposalDTO,
  userId?: string,
): Promise<void> {
  await tx.commercialFlowEvent.create({
    data: {
      tenantId: dto.tenantId,
      space: dto.space,
      type: "proposal.email_sent",
      message: `Proposta "${dto.title}" teve o 1º e-mail aceito pelo SMTP.`,
      dealId: dto.dealId,
      proposalId: dto.id,
      createdById: userId ?? null,
    },
  });
}

export interface SendProposalByEmailResult {
  proposal: ProposalDTO;
  sent: boolean;
  sentTo?: string;
  error?: string;
}

/**
 * Envia (ou reenvia) a Proposal por e-mail com o link público, e só DEPOIS
 * do SMTP confirmar sucesso aciona o mecanismo autoritativo de SENT — o
 * MESMO claim central (`claimProposalSent`) usado por `sendProposal` e
 * `markSentByShareToken` (revisão final PR #266, blocker 3), nunca
 * duplicado. `sendProposal()` em si fica intocado: se ele passasse a mandar
 * e-mail, a rota machine/N8N (que chama a mesma função) passaria a mandar
 * e-mail também.
 *
 * Concorrência (revisão final PR #266, blockers 2/3/4):
 * - Lock `proposal-send:<tenantId>:<space>:<id>` — MESMA chave usada por
 *   `sendProposal`/`markSentByShareToken`, serializa os 3 caminhos entre si.
 * - `SELECT ... FOR UPDATE` na própria linha da Proposal, adquirido logo
 *   depois do advisory lock, ANTES de qualquer leitura de negócio — segura
 *   um row lock real do Postgres pela duração INTEIRA do envio (SMTP
 *   incluso). Qualquer outro escritor (`updateProposal`, o `<select>` de
 *   status, etc.) que tente alterar `clientId`/`dealId`/`title`/`total`/
 *   `status`/`isCurrent` desta MESMA linha bloqueia até este envio terminar
 *   (commit ou rollback) — o snapshot comercial usado pelo e-mail em
 *   trânsito nunca é alterado por baixo dele. Efeito colateral aceito e
 *   documentado (revisão final PR #267, item 4): `markViewedByShareToken`
 *   (abrir o link público de uma Proposal SENT) faz um `UPDATE` comum na
 *   MESMA linha — se isto rodar enquanto um reenvio por e-mail está em
 *   andamento, a abertura do link espera o reenvio terminar (nunca erro,
 *   nunca perde o VIEWED, só demora até o SMTP responder). Não redesenhado
 *   nesta revisão por não ser uma falha real (sem deadlock, sem corrupção).
 *
 * Diferenciar e-mail de "virou SENT sem e-mail nenhum" (revisão final PR
 * #267): `status` sozinho não diz se um e-mail já saiu — `/enviar` cru,
 * `markSentByShareToken` (link público), o `<select>` do painel e a rota
 * machine/N8N podem todos levar DRAFT→SENT sem nenhum SMTP. Por isso a
 * decisão sob o lock usa o marcador transacional `proposal.email_sent`
 * (`hasProposalEmailSentMarker`/`recordProposalEmailSentMarker`) — mas
 * NUNCA a ausência dele como prova histórica (hotfix final PR 7, item 1):
 * uma Proposal já SENT/VIEWED de ANTES desta requisição pode perfeitamente
 * já ter recebido um e-mail de verdade num tempo anterior a este marcador
 * ter passado a existir no sistema — inferir "nunca recebeu e-mail" só
 * pela falta dele corromperia o reenvio de propostas legadas (mandaria o
 * template de 1º envio pra um cliente que já tinha recebido a proposta
 * antes). A intenção capturada ANTES do lock (`intendedResend`) é
 * autoritativa só pra decidir SE isto é uma ação explícita de reenvio —
 * nunca combinada com a ausência do marcador pra "provar" histórico:
 * - `fresh.status === "DRAFT"` → sempre `first_send` (1º e-mail de
 *   verdade), independente do que a leitura pré-lock achava.
 * - `fresh.status` SENT/VIEWED e `intendedResend` (o chamador já lia
 *   SENT/VIEWED antes do lock — ação explícita de reenvio, ex.: clicou
 *   "Reenviar e-mail" vendo esse status) → SEMPRE `resend`: manda o e-mail,
 *   template de reenvio, loga `proposal.email_resent`, e se o marcador
 *   ainda não existir (proposta legada, de antes deste marcador existir,
 *   ou SENT por outro canal antes deste reenvio explícito) grava-o TAMBÉM
 *   depois do sucesso, só pra estabelecer a baseline daqui pra frente —
 *   nunca pra reclassificar ESTA chamada.
 * - `fresh.status` SENT/VIEWED e `!intendedResend` (o chamador lia DRAFT
 *   antes do lock — pretendia um 1º envio) → aqui sim a existência do
 *   marcador decide, porque as DUAS alternativas aconteceram DURANTE esta
 *   MESMA corrida (nunca antes dela): se existe, outra chamada de e-mail
 *   venceu enquanto esperávamos → `noop_duplicate` (sucesso idempotente,
 *   ZERO SMTP); se não existe, foi outro canal sem e-mail (link público,
 *   `/enviar`, WhatsApp, machine/N8N) que venceu → `first_send_late`: manda
 *   o 1º e-mail de verdade (template de 1º envio), grava o marcador, mas
 *   NÃO repete o claim/efeitos de SENT (já rodaram no canal que gerou o
 *   SENT).
 *
 * Falha de SMTP nunca marca SENT nem grava o marcador (a escrita só
 * acontece dentro do branch de sucesso, na mesma transação que ainda não
 * commitou nada) — e o erro devolvido é sempre `PROPOSAL_EMAIL_SEND_ERROR`,
 * nunca o texto cru do Nodemailer (blocker 8).
 *
 * Risco residual conhecido e aceito (sem outbox/fila — fora de escopo): se
 * o e-mail for entregue mas o processo/Postgres falhar ANTES do commit
 * desta transação, nem a Proposal vira SENT nem o marcador é gravado, mesmo
 * o cliente já tendo recebido o link — uma nova tentativa trata como 1º
 * envio de novo (podendo mandar um 2º e-mail real). Não há atomicidade real
 * entre SMTP e Postgres sem um outbox persistente. Mitigação parcial: o
 * link já funciona nesse cenário — abrir a página pública aciona
 * `markSentByShareToken`, que sozinho já corrige o status pra SENT (ainda
 * que sem o marcador `email_sent`, o que é consistente: nenhum e-mail saiu
 * por aquele canal).
 */
export async function sendProposalByEmail(
  id: string,
  opts: { userId?: string; spaceOverride?: SpaceId } = {},
): Promise<SendProposalByEmailResult> {
  const space = opts.spaceOverride ?? (await getActiveSpaceId());

  const preLockRow = await prisma.proposal.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    select: { status: true, clientId: true },
  });
  const intendedResend =
    preLockRow?.status === "SENT" || preLockRow?.status === "VIEWED";

  // Resolvidos ANTES da transação (nunca dentro do lock — ver docstring
  // abaixo sobre manter o trabalho sob lock no mínimo): logo do Space em
  // destaque, logo do cliente como selo secundário de parceria. Os dois são
  // `null` graciosamente quando não houver — nenhum bloqueia o envio.
  const [spaceLogo, clientLogo] = await Promise.all([
    getSpaceLogo(space),
    preLockRow?.clientId
      ? getClientLogoForEmbedding(preLockRow.clientId)
      : Promise.resolve(null),
  ]);
  const spaceLogoUrl = spaceLogo
    ? `${emailAssetBaseUrl()}/api/marca/${space}/logo`
    : null;
  const clientLogoUrl = clientLogo
    ? `${emailAssetBaseUrl()}/api/public/clientes/${preLockRow?.clientId}/logo`
    : null;

  // Fora da transação de propósito (blocker 6): quando o transporter ainda
  // não está cacheado no processo, isto paga o `verify()` (até
  // connectionTimeout+greetingTimeout) SEM segurar lock/linha nenhuma. É
  // também, de propósito, a MESMA janela em que `/enviar`,
  // `markSentByShareToken`, machine/N8N ou o gatilho implícito de
  // WhatsApp/copiar link podem levar esta Proposal de DRAFT a SENT sem
  // nenhum e-mail — por isso a decisão de "1º envio vs. reenvio" só é
  // tomada de verdade SOB o lock, nunca aqui.
  const warmup = await ensureEmailTransportReady();

  const outcome = await prisma.$transaction(
    async (tx) => {
      await acquireProposalSendLock(tx, TENANT_ID, space, id);
      // Blocker 2: segura a própria linha da Proposal pela duração inteira
      // do envio — ver docstring acima.
      await tx.$queryRaw`SELECT id FROM "Proposal" WHERE id = ${id} FOR UPDATE`;

      const fresh = await tx.proposal.findFirst({
        where: { id, tenantId: TENANT_ID, space, deletedAt: null },
        include: includeRelations,
      });
      if (!fresh) throw new NotFoundError("Proposta não encontrada");
      let dto = toProposalDTO(fresh);
      // Blocker 1: e-mail lido direto da linha, nunca do DTO (que não o
      // carrega desde a revisão final do PR #266).
      const clientEmailRow = fresh.client?.email ?? null;

      const isCurrentlySent = dto.status === "SENT" || dto.status === "VIEWED";
      if (dto.status !== "DRAFT" && !isCurrentlySent) {
        throw new BadRequestError(
          "Esta proposta não pode ser enviada por e-mail neste status.",
        );
      }

      // Ver docstring da função (hotfix final PR 7, item 1) — decide sob o
      // lock; a ausência do marcador NUNCA é usada como prova de que uma
      // Proposal que já estava SENT/VIEWED antes desta chamada nunca
      // recebeu e-mail (proposta legada) — só decide entre `noop_duplicate`
      // e `first_send_late` quando as duas alternativas são
      // necessariamente recentes (aconteceram durante ESTA corrida).
      let mode: "first_send" | "first_send_late" | "resend" | "noop_duplicate";
      if (dto.status === "DRAFT") {
        mode = "first_send";
      } else if (intendedResend) {
        // Ação explícita de reenvio (o chamador já via SENT/VIEWED antes do
        // lock) — sempre reenvia, nunca depende do marcador pra decidir.
        mode = "resend";
      } else {
        // Chamador pretendia um 1º envio (leu DRAFT antes do lock), mas a
        // proposta já não é mais DRAFT — a mudança aconteceu DURANTE esta
        // corrida, então o marcador aqui É prova válida de qual dos dois
        // canais venceu.
        const emailAlreadySent = await hasProposalEmailSentMarker(
          tx,
          TENANT_ID,
          dto.id,
        );
        mode = emailAlreadySent ? "noop_duplicate" : "first_send_late";
      }

      if (mode === "noop_duplicate") {
        // Outra chamada de EMAIL já confirmou o 1º envio enquanto
        // esperávamos o lock — sucesso idempotente, ZERO SMTP.
        return {
          dto,
          sent: true as const,
          mode,
          sentTo: clientEmailRow ?? undefined,
          error: undefined as string | undefined,
        };
      }

      // PR 6 — só a canônica/atual do Deal pode ser enviada pelo fluxo
      // comercial normal (mesmo padrão de `advanceDealOnProposalSent`,
      // `crm/repository.ts`); avulsa (sem Deal) não tem grupo a desambiguar.
      if (dto.dealId) {
        const siblings = await tx.proposal.findMany({
          where: {
            dealId: dto.dealId,
            tenantId: TENANT_ID,
            space,
            deletedAt: null,
          },
          select: { id: true, status: true, isCurrent: true },
        });
        const canonical = deriveCanonicalProposal(siblings).proposal;
        if (!canonical || canonical.id !== dto.id) {
          throw new BadRequestError(
            "Esta não é a proposta atual deste negócio — defina como atual antes de enviar por e-mail.",
          );
        }
      }

      // Revalida no ENVIO, nunca confia só na checagem da criação (o
      // e-mail do Client pode ter mudado depois) — mesma checagem já
      // reaproveitada em `generateAndSendContractForAccepted` acima.
      if (!isValidContractEmail(clientEmailRow)) {
        throw new BadRequestError(
          "O cliente não tem e-mail válido cadastrado. Cadastre ou corrija o e-mail do cliente para enviar a proposta.",
        );
      }
      const email = clientEmailRow as string;

      if (mode === "first_send") {
        // Blocker 5: mesma validação dos demais caminhos de envio — proposta
        // financeiramente inconsistente nunca gera SMTP nem vira SENT.
        validatedBillingPlanForProposal(dto);
      }

      if (!dto.shareToken) {
        const withToken = await tx.proposal.update({
          where: { id },
          data: { shareToken: randomUUID() },
          include: includeRelations,
        });
        dto = toProposalDTO(withToken);
      }

      const link = buildProposalLink(dto.shareToken as string);
      const brandName = isSpaceId(space) ? getSpace(space).name : "LeadForge";
      const { subject, html } = proposalEmail({
        brandName,
        spaceLogoUrl,
        clientName: dto.clientName ?? null,
        clientLogoUrl,
        title: dto.title,
        total: dto.total,
        validUntil: dto.validUntil,
        link,
        // Só o template de REENVIO num reenvio de verdade — `first_send_late`
        // é, pro conteúdo, o 1º e-mail do cliente, mesmo com o status já em
        // SENT/VIEWED por outro canal.
        resend: mode === "resend",
      });

      const dispatch = await resolveEmailDispatch({
        eventKey: "proposal.sent",
        tenantId: TENANT_ID,
        space,
        to: email,
        clientId: fresh.clientId,
      });
      const sendResult = warmup.ready
        ? await sendEmail({
            to: email,
            subject,
            html,
            ...(dispatch.senderProfile
              ? { senderProfile: dispatch.senderProfile }
              : {}),
            ...(dispatch.cc.length > 0 ? { cc: dispatch.cc } : {}),
          })
        : { success: false as const, error: warmup.error };
      if (!sendResult.success) {
        return {
          dto,
          sent: false as const,
          mode,
          sentTo: undefined as string | undefined,
          error: PROPOSAL_EMAIL_SEND_ERROR,
        };
      }

      if (mode === "first_send" || mode === "first_send_late") {
        // Marcador transacional (revisão final PR #267) — grava DENTRO
        // desta mesma transação, junto do sucesso do SMTP. Nestes 2 modos
        // ele nunca existe ainda (por construção do próprio `mode` acima).
        await recordProposalEmailSentMarker(tx, dto, opts.userId);
      } else if (mode === "resend") {
        // Hotfix final PR 7, item 1: reenvio explícito de uma Proposal que
        // pode ser legada (SENT/VIEWED de antes do marcador existir, ou
        // enviada por outro canal antes deste reenvio) — se o marcador
        // ainda não existe, grava-o AGORA só pra estabelecer a baseline
        // daqui pra frente; nunca reclassifica ESTA chamada (que já É
        // `resend`, decidido pela intenção explícita, não pelo marcador).
        const alreadyHasMarker = await hasProposalEmailSentMarker(
          tx,
          TENANT_ID,
          dto.id,
        );
        if (!alreadyHasMarker) {
          await recordProposalEmailSentMarker(tx, dto, opts.userId);
        }
      }

      if (mode === "first_send") {
        // `claimProposalSent` é sempre esperado `true` aqui: estamos sob o
        // MESMO lock que serializa sendProposal/markSentByShareToken/
        // sendProposalByEmail (blocker 3), e acabamos de confirmar
        // `fresh.status === "DRAFT"` SOB esse lock — nada mais pôde ter
        // mudado isso no meio.
        await claimProposalSent(tx, TENANT_ID, space, id);
        const updated = await tx.proposal.findFirst({
          where: { id, tenantId: TENANT_ID, space, deletedAt: null },
          include: includeRelations,
        });
        dto = toProposalDTO(updated!);
      }
      // `first_send_late`: status já é SENT/VIEWED por outro canal — NÃO
      // repete claim nem `runProposalSentSideEffects` (já rodaram lá).

      return {
        dto,
        sent: true as const,
        mode,
        sentTo: email,
        error: undefined as string | undefined,
      };
    },
    { timeout: SEND_PROPOSAL_EMAIL_LOCK_TIMEOUT_MS },
  );

  if (outcome.sent && outcome.mode === "first_send") {
    // 1º envio real (proposta ainda DRAFT quando o lock foi tomado): o
    // MESMO caminho de `sendProposal` (freeze/follow-ups/evento
    // `proposal.sent`/avanço de stage) — nunca duplicado.
    await runProposalSentSideEffects(outcome.dto, opts.userId);
  } else if (outcome.sent && outcome.mode === "resend") {
    // Reenvio real: nunca repete os efeitos de SENT (já commitados antes) —
    // só registra que um e-mail novo saiu. Sem e-mail/CPF/CNPJ/telefone na
    // mensagem (blocker 7) — `sentTo` continua disponível pro painel
    // autenticado no retorno da função, só não vai pra CommercialFlowEvent.
    await logCommercialEvent({
      tenantId: TENANT_ID,
      space,
      dealId: outcome.dto.dealId,
      proposalId: outcome.dto.id,
      type: "proposal.email_resent",
      message: `Proposta "${outcome.dto.title}" reenviada por e-mail.`,
      userId: opts.userId,
    });
  }
  // "first_send_late" e "noop_duplicate" não precisam de nada pós-commit —
  // o marcador (quando gravado) já saiu DENTRO da transação, e o status já
  // era SENT/VIEWED por outro canal que já rodou seus próprios efeitos.

  return {
    proposal: outcome.dto,
    sent: outcome.sent,
    sentTo: outcome.sentTo,
    error: outcome.error,
  };
}

/** Transiciona SENT → VIEWED na primeira abertura do link público (idempotente). */
export async function markViewedByShareToken(
  shareToken: string,
): Promise<ProposalDTO | null> {
  const p = await prisma.proposal.findFirst({
    where: { shareToken, tenantId: TENANT_ID, deletedAt: null },
  });
  if (!p || !canTransition(p.status, "VIEWED")) return null;
  const updated = await prisma.proposal.update({
    where: { id: p.id },
    data: { status: "VIEWED" },
    include: includeRelations,
  });
  return toProposalDTO(updated);
}

/**
 * Lease do claim de efeitos de expiração (hotfix final PR 8, item 1) —
 * tempo máximo que `expirationEffectsClaimedAt` é respeitado como "outro
 * worker já está cuidando disto". Depois de vencida, um novo worker pode
 * reivindicar de novo mesmo que o dono original nunca tenha limpo a lease
 * (processo morto — crash, kill -9, deploy no meio). Simples e baseada em
 * tempo, de propósito (sem fencing token, sem Redis/fila): aceita o
 * tradeoff conhecido de um worker só LENTO (não morto) poder colidir com
 * um 2º depois do lease vencer — inofensivo aqui porque
 * `applyExpirationEffects` já é idempotente em cada passo.
 */
export const EXPIRATION_EFFECTS_LEASE_MS = 5 * 60 * 1000;

/**
 * Efeitos críticos da expiração (PR 8, item 3 — hotfix final): cancelar
 * follow-ups pendentes, logar `proposal.expired` exatamente uma vez, e
 * mover o Deal pra renegociação quando esta é a Proposal canônica/atual.
 * Chamada tanto por quem ACABOU de vencer o claim EXPIRED quanto por um
 * REPARO tardio (Proposal já EXPIRED de uma execução anterior que falhou
 * no meio) — idempotente por construção em todos os passos:
 * `cancelProposalFollowUps` só mexe em follow-ups PENDING (já cancelados
 * não mudam), o evento só é logado se ainda não existir um
 * `proposal.expired` pra esta Proposal, e `moveDealToRenegotiation` já
 * no-opa sozinha se o Deal já estiver em renegociação.
 *
 * NUNCA gerencia `expirationEffectsClaimedAt`/`expirationEffectsAppliedAt`
 * sozinha — quem chama (`expireProposalById`) já reivindicou a LEASE
 * (`updateMany` condicional) ANTES de chamar, e libera a lease se isto
 * lançar. Ver comentário lá: uma versão anterior usava um único marker
 * como claim+lock — sob 2 chamadas concorrentes que liam o marker `null`
 * ao mesmo tempo, as DUAS decidiam rodar e duplicavam o evento (bug pego
 * pelo teste de concorrência deste mesmo arquivo); e um único marker
 * setado ANTES de terminar também significava que um crash no meio
 * marcava a Proposal como "aplicada" pra sempre, sem chance de reparo.
 */
async function applyExpirationEffects(
  dto: ProposalDTO,
  space: SpaceId,
): Promise<void> {
  const alreadyLogged = await prisma.commercialFlowEvent.findFirst({
    where: { proposalId: dto.id, type: "proposal.expired" },
    select: { id: true },
  });

  await cancelProposalFollowUps({
    proposalId: dto.id,
    reason: "proposta expirada",
  });

  if (!alreadyLogged) {
    await logCommercialEvent({
      tenantId: dto.tenantId,
      space,
      dealId: dto.dealId,
      proposalId: dto.id,
      type: "proposal.expired",
      message: `Proposta "${dto.title}" expirou sem aceite.`,
    });
  }

  if (dto.dealId) {
    // Efeito secundário sobre o Deal — pode falhar (não-canônica é um
    // {moved:false} normal, nunca lança; uma falha de infra REAL, sim,
    // lança e propaga pro try/catch de `expireProposalById`, que desfaz o
    // claim de propósito pra reprocessar depois).
    await moveDealToRenegotiation(dto.dealId, dto.tenantId, space, {
      proposalId: dto.id,
      proposalTitle: dto.title,
      armRecoveryDeadline: true,
      requireCanonicalProposal: true,
    });
  }
}

/**
 * Único caminho autoritativo pra expirar UMA Proposal (PR 8, item 3) — a
 * página pública (`markExpiredIfPastDue`, abaixo) e o cron
 * (`runExpirationSweep`, `comercial/expiracao.ts`) usam esta MESMA regra;
 * antes cada um tinha sua própria escrita direta, e só um dos dois
 * cancelava follow-ups. Claim condicional (`status IN (SENT,VIEWED)` no
 * WHERE): só quem vence o `updateMany` PODE precisar rodar os efeitos —
 * mesmo idioma de `claimProposalSent` (PR 7).
 *
 * Hotfix final PR 8 (item 3, revisado no item 1 do hotfix seguinte): o
 * claim de status (`status → EXPIRED`) e os efeitos críticos
 * (`applyExpirationEffects`) commitam em passos SEPARADOS de propósito —
 * juntar tudo numa única transação exigiria segurar o lock do Deal
 * (`acquireStageTransitionLock`, dentro de `moveDealToRenegotiation`) e
 * escrever a Proposal na MESMA transação, um lock-order novo que a
 * auditoria deste hotfix preferiu não introduzir sem necessidade (ver
 * relatório). Em vez de "atômico", o design é "nunca perde o rastro", com
 * DOIS markers de papéis diferentes (nunca um só fazendo os dois papéis):
 * - `expirationEffectsAppliedAt`: permanente, só setado depois que TODOS
 *   os efeitos terminam de verdade — é o que decide "nunca mais
 *   reprocessar".
 * - `expirationEffectsClaimedAt`: lease TEMPORÁRIA (`EXPIRATION_EFFECTS_
 *   LEASE_MS`) — impede 2 workers rodando os efeitos ao mesmo tempo; se o
 *   processo morre no meio (crash) sem liberar a lease, ela expira sozinha
 *   e um worker seguinte repara. Nunca usar `appliedAt` como lock: setá-lo
 *   ANTES de terminar (como uma versão anterior fazia) significa que um
 *   crash no meio marca a Proposal como "aplicada" pra sempre, sem chance
 *   de reparo — exatamente o bug que este desenho evita.
 *
 * Se a Proposal tem Deal: só afeta o Deal (move pra `renegociacao`, arma a
 * janela de 7 dias, cria o follow-up) quando esta Proposal é REALMENTE a
 * canônica/atual do Deal (`deriveCanonicalProposal`, mesmo idioma de
 * `advanceDealOnProposalSent` — checado sob o lock do Deal, dentro de
 * `moveDealToRenegotiation`). Uma alternativa antiga expirando nunca move
 * o Deal; ambiguidade (`deriveCanonicalProposal` sem vencedora) também
 * nunca move — fail closed, só a Proposal expira normalmente.
 */
export async function expireProposalById(
  proposalId: string,
  space: SpaceId,
): Promise<ProposalDTO | null> {
  // Hotfix finalíssimo PR 8 (retry pós-#277): o claim de status
  // (`SENT/VIEWED → EXPIRED`) e o marcador `proposal.expiration_processing_
  // started` commitam ATOMICAMENTE na MESMA transação — se o claim vencer
  // (`count === 1`), o evento SEMPRE existe junto; se a transação falhar
  // por qualquer motivo, NENHUM dos dois existe. É o que permite, mais
  // abaixo, diferenciar com segurança "esta Proposal expirou pelo
  // protocolo NOVO (retry sempre pode continuar os efeitos, mesmo que
  // `proposal.expired` já tenha sido logado numa tentativa anterior)" de
  // "isto é legado das migrations anteriores, sem este marcador — nunca
  // reprocessar sozinho" (ver comentário mais abaixo). Sem PII na
  // mensagem, mesmo padrão de todo `CommercialFlowEvent`.
  const claim = await prisma.$transaction(async (tx) => {
    const claimResult = await tx.proposal.updateMany({
      where: {
        id: proposalId,
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        status: { in: ["SENT", "VIEWED"] },
      },
      data: { status: "EXPIRED" },
    });
    if (claimResult.count === 1) {
      await tx.commercialFlowEvent.create({
        data: {
          tenantId: TENANT_ID,
          space,
          type: "proposal.expiration_processing_started",
          proposalId,
          message: "Início do processamento de expiração.",
        },
      });
    }
    return claimResult;
  });

  const fresh = await prisma.proposal.findFirst({
    where: { id: proposalId, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeRelations,
  });
  if (!fresh) return null;
  const dto = toProposalDTO(fresh);

  // PODE precisar rodar os efeitos se: (a) venceu o claim agora, OU (b) já
  // estava EXPIRED de uma execução anterior mas os efeitos ainda não
  // terminaram (reparo tardio) — nunca se já foi totalmente processada, e
  // nunca se nem sequer está EXPIRED (perdeu o claim pra outra transição
  // de verdade, ex.: já foi aceita). "PODE" porque isto é só um filtro
  // barato — quem decide de verdade é a lease, abaixo.
  const mightNeedEffects =
    claim.count === 1 ||
    (fresh.status === "EXPIRED" && !fresh.expirationEffectsAppliedAt);
  if (!mightNeedEffects) return dto;

  // Regra autoritativa de reparo (hotfix finalíssimo pós-#277) — só se
  // aplica quando esta PRÓPRIA chamada NÃO foi quem transicionou pra
  // EXPIRED agora (`claim.count !== 1`) — uma expiração nova de verdade
  // nunca é bloqueada por esta regra; o worker atual sempre termina os
  // próprios efeitos normalmente, mesmo que `proposal.expired` acabe
  // sendo logado no meio do caminho por ELE MESMO (o marcador `started`,
  // acima, já existe de qualquer jeito, criado atomicamente com o claim).
  if (claim.count !== 1) {
    const [startedMarker, alreadyLogged] = await Promise.all([
      prisma.commercialFlowEvent.findFirst({
        where: {
          tenantId: TENANT_ID,
          space,
          proposalId,
          type: "proposal.expiration_processing_started",
        },
        select: { id: true },
      }),
      prisma.commercialFlowEvent.findFirst({
        where: {
          tenantId: TENANT_ID,
          space,
          proposalId,
          type: "proposal.expired",
        },
        select: { id: true },
      }),
    ]);

    if (!startedMarker && alreadyLogged) {
      // LEGADO AMBÍGUO: sem o marcador `started` (Proposal expirada antes
      // deste protocolo existir, pelas migrations #274/#275/#276), mas
      // `proposal.expired` já existe — não há como provar se
      // `moveDealToRenegotiation` terminou de rodar antes da interrupção
      // (se houve alguma). Decidir sozinho — reabrir OU restaurar um
      // valor por adivinhação — arriscaria mover um Deal legítimo pra
      // trás. Fail closed: nunca reivindica a lease, nunca roda efeito
      // nenhum, nunca toca o Deal, nunca marca appliedAt. Vira só uma
      // candidata em `findAmbiguousExpirationEffectsCandidates`, pra
      // revisão manual.
      return dto;
    }
    // Ou (a) `startedMarker` existe — protocolo NOVO, o claim que iniciou
    // esta expiração commitou atomicamente com o marcador; uma falha
    // depois de `proposal.expired` (ou de qualquer outro passo) e antes de
    // terminar é sempre retomável com segurança, mesmo que o evento já
    // exista (`applyExpirationEffects` já é idempotente ali) — ou (b)
    // nenhum dos dois marcadores existe — interrupção comprovada ANTES do
    // log, reparo automático sempre foi seguro. Nos dois casos, segue pro
    // claim de lease abaixo normalmente.
  }

  // Reivindica a LEASE — mesmo idioma do claim de status acima
  // (`updateMany` condicional, nunca ler+decidir separado): 2 chamadas
  // concorrentes que ambas leem `appliedAt === null` não podem ambas
  // decidir rodar. Disponível pra reivindicar quando: nunca foi
  // reivindicada (`claimedAt IS NULL`) OU a lease anterior já venceu
  // (`claimedAt` mais velho que `EXPIRATION_EFFECTS_LEASE_MS` — o dono
  // original travou/morreu no meio e nunca liberou).
  //
  // Revisão pós-#274 (item 2): `claimedAt` guardado em `myClaimedAt` é o
  // TOKEN DE PROPRIEDADE deste worker — TODA escrita seguinte (limpar no
  // catch, marcar sucesso) precisa reconfirmar `expirationEffectsClaimedAt
  // === myClaimedAt` no WHERE, nunca um `update({id})` incondicional. Sem
  // isso: se este worker ficar LENTO (não morto) e sua lease vencer
  // enquanto ainda está rodando, um 2º worker reivindica de verdade
  // (`claimedAt` passa a ser dele); quando o 1º finalmente termina/falha,
  // um `update({id})` sem essa condição limparia ou "completaria" por
  // cima da lease do 2º worker, que ainda está ativo — dois workers
  // rodando os mesmos efeitos ao mesmo tempo, e um deles podendo apagar o
  // controle do outro no meio.
  const myClaimedAt = new Date();
  const leaseExpiresBefore = new Date(
    myClaimedAt.getTime() - EXPIRATION_EFFECTS_LEASE_MS,
  );
  const leaseClaim = await prisma.proposal.updateMany({
    where: {
      id: proposalId,
      tenantId: TENANT_ID,
      space,
      status: "EXPIRED",
      expirationEffectsAppliedAt: null,
      OR: [
        { expirationEffectsClaimedAt: null },
        { expirationEffectsClaimedAt: { lt: leaseExpiresBefore } },
      ],
    },
    data: { expirationEffectsClaimedAt: myClaimedAt },
  });
  if (leaseClaim.count !== 1) return dto; // outro worker já está cuidando (lease ainda válida)

  try {
    await applyExpirationEffects(dto, space);
  } catch {
    // Falha NORMAL (o processo continua vivo pra rodar este catch) — libera
    // a lease imediatamente, sem esperar vencer, pra não atrasar um reparo
    // que já poderia acontecer agora. SÓ libera se a lease ainda for a
    // MESMA que este worker reivindicou (`myClaimedAt`) — se outro worker
    // já assumiu (este ficou lento e o lease venceu enquanto ainda
    // rodava), nunca mexe na lease de quem quer que seja dono agora.
    await prisma.proposal
      .updateMany({
        where: {
          id: proposalId,
          tenantId: TENANT_ID,
          space,
          expirationEffectsClaimedAt: myClaimedAt,
        },
        data: { expirationEffectsClaimedAt: null },
      })
      .catch(() => {});
    return dto;
  }

  // Sucesso: marca "aplicado" (permanente) e libera a lease na MESMA
  // escrita — condicionado a `expirationEffectsClaimedAt === myClaimedAt`,
  // mesmo raciocínio do catch acima. Se `count !== 1`, a lease já foi
  // substituída enquanto os efeitos rodavam (este worker ficou lento
  // demais) — os DADOS já foram corrigidos de verdade (follow-ups
  // cancelados, Deal movido — idempotentes, sem problema terem rodado),
  // mas ESTE worker não pode declarar completion "em nome" de quem for
  // dono agora; o dono atual, ao processar (de novo, redundante mas
  // seguro), vê tudo já feito e marca `appliedAt` corretamente ele mesmo.
  await prisma.proposal.updateMany({
    where: {
      id: proposalId,
      tenantId: TENANT_ID,
      space,
      expirationEffectsClaimedAt: myClaimedAt,
      expirationEffectsAppliedAt: null,
      status: "EXPIRED",
    },
    data: {
      expirationEffectsAppliedAt: new Date(),
      expirationEffectsClaimedAt: null,
    },
  });

  const after = await prisma.proposal.findFirst({
    where: { id: proposalId, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeRelations,
  });
  return after ? toProposalDTO(after) : dto;
}

/** Uma linha candidata a auditoria manual — ver `findAmbiguousExpirationEffectsCandidates`. */
export interface AmbiguousExpirationEffectsCandidate {
  proposalId: string;
  dealId: string;
  updatedAt: Date;
  /** Slug da etapa ATUAL do Deal — sinal informativo (nunca um filtro): se
   *  não for "renegociacao", é um indício (não uma prova) de que
   *  `moveDealToRenegotiation` pode não ter rodado até o fim. */
  dealStageSlug: string | null;
  /** Categoria ATUAL do Deal — WON/LOST aqui explica de forma legítima por
   *  que o Deal não está (mais) em renegociação, sem indicar problema. */
  dealCategory: string | null;
}

/**
 * Auditoria MANUAL, somente leitura (hotfix pós-#276) — NUNCA corrige nada
 * sozinha, só lista candidatas. Definição revisada: a cadeia real de
 * migrations (#274→#275→#276) já deixa toda Proposal EXPIRED pós-rollout
 * event-backed com `expirationEffectsAppliedAt = NULL` (o #275 zerou; o
 * #276 só restringiu o critério de reabertura FUTURA, nunca restaurou o
 * que já tinha sido zerado) — por isso o candidato de hoje é
 * `appliedAt IS NULL` (não mais `IS NOT NULL`, como uma versão anterior
 * desta função supunha, antes de confirmarmos que o #275 já roda primeiro
 * e mais amplo em qualquer aplicação sequencial real da cadeia).
 *
 * Critério (revisado no hotfix finalíssimo pós-#277): Proposal EXPIRED,
 * pós-rollout, com Deal vinculado, com `proposal.expired` já logado (prova
 * que `cancelProposalFollowUps` e o log terminaram) MAS
 * `expirationEffectsAppliedAt` ainda null E SEM o marcador
 * `proposal.expiration_processing_started`. Esse último ponto é a
 * diferença-chave desta revisão: sem o marcador `started`, esta Proposal
 * expirou ANTES do protocolo novo existir (legado das migrations
 * #274/#275/#276) — `expireProposalById` já retoma sozinha, com
 * segurança, qualquer Proposal que TENHA o marcador (protocolo novo,
 * sempre idempotente); só o legado sem marcador é genuinamente ambíguo,
 * porque não há como provar se `moveDealToRenegotiation` chegou a rodar
 * antes da interrupção (se houve alguma) — a revisão é sempre manual,
 * usando `dealStageSlug`/`dealCategory` como contexto (nunca como filtro
 * que decide sozinho).
 *
 * Só considera Proposals COM Deal vinculado: sem Deal, não existe 3º passo
 * pra falhar — o evento já prova conclusão total, então não há nada
 * ambíguo pra reportar.
 *
 * Escopo SaaS obrigatório (tenant + space) — recebe os dois já resolvidos
 * pelo chamador (nunca lidos de cookie/sessão aqui dentro, e nunca aceitos
 * de origem não confiável como o corpo de uma futura rota): `Proposal` e
 * `CommercialFlowEvent` filtram tenantId+space diretamente; `Deal` entra
 * no JOIN já filtrado pelos dois (nunca WHERE solto, pra um Deal de outro
 * tenant/space nunca vazar contexto, mesmo via LEFT JOIN); `PipelineStage`
 * não tem colunas de tenant/space próprias — é alcançada só através do
 * Deal já escopado, nunca filtrada sozinha.
 */
export async function findAmbiguousExpirationEffectsCandidates(params: {
  tenantId: string;
  space: SpaceId;
  rolloutAt: Date;
}): Promise<AmbiguousExpirationEffectsCandidate[]> {
  const { tenantId, space, rolloutAt } = params;
  return prisma.$queryRaw<AmbiguousExpirationEffectsCandidate[]>`
    SELECT
      p.id AS "proposalId",
      p."dealId" AS "dealId",
      p."updatedAt" AS "updatedAt",
      ps."slug" AS "dealStageSlug",
      d."stage" AS "dealCategory"
    FROM "Proposal" p
    LEFT JOIN "Deal" d
      ON d.id = p."dealId" AND d."tenantId" = ${tenantId} AND d."space" = ${space}
    LEFT JOIN "PipelineStage" ps ON ps.id = d."stageId"
    WHERE p."tenantId" = ${tenantId}
      AND p."space" = ${space}
      AND p."status" = 'EXPIRED'
      AND p."dealId" IS NOT NULL
      AND p."expirationEffectsAppliedAt" IS NULL
      AND p."updatedAt" >= ${rolloutAt}
      AND EXISTS (
        SELECT 1 FROM "CommercialFlowEvent" e
        WHERE e."proposalId" = p.id
          AND e."type" = 'proposal.expired'
          AND e."tenantId" = ${tenantId}
          AND e."space" = ${space}
      )
      AND NOT EXISTS (
        SELECT 1 FROM "CommercialFlowEvent" e2
        WHERE e2."proposalId" = p.id
          AND e2."type" = 'proposal.expiration_processing_started'
          AND e2."tenantId" = ${tenantId}
          AND e2."space" = ${space}
      )
    ORDER BY p."updatedAt" DESC
  `;
}

/**
 * Transiciona para EXPIRED quando `validUntil` já passou (checado ao servir
 * o link público, mesmo padrão de validade do módulo de Cupons). Retorna a
 * proposta possivelmente atualizada — nunca lança. Pré-checagem barata
 * (`isExpired`/`canTransition`) evita bater no banco no caso comum (não
 * venceu ainda); quando indica que expirou, delega pro claim autoritativo
 * compartilhado (`expireProposalById`) — nunca uma escrita própria.
 */
export async function markExpiredIfPastDue(
  proposal: ProposalDTO,
): Promise<ProposalDTO> {
  if (!proposal.validUntil || !canTransition(proposal.status, "EXPIRED")) {
    return proposal;
  }
  const { timezone } = await getBusinessHours();
  if (!isExpired(proposal.validUntil, new Date(), timezone)) return proposal;
  const expired = await expireProposalById(
    proposal.id,
    proposal.space as SpaceId,
  );
  return expired ?? proposal;
}

/**
 * Ação dedicada "Renegociar" (PR 8, item 2) — única forma de reabrir uma
 * Proposal REJECTED pro lado comercial: move o Deal vinculado pra
 * "renegociacao" e cria o follow-up de recuperação (via
 * `moveDealToRenegotiation`, mesmo lock+releitura de sempre). Deliberado
 * `armRecoveryDeadline: false` — é uma decisão humana de tentar de novo,
 * não uma expiração automática, então NUNCA arma o contador dos 7 dias
 * (item 2: "proposalRecoveryDeadline permanece null"). Também não exige
 * que seja a Proposal canônica/atual do Deal (`requireCanonicalProposal:
 * false`): o operador já escolheu conscientemente ESTA proposta rejeitada
 * pra renegociar, diferente do caminho automático de expiração.
 */
export async function renegotiateRejectedProposal(
  proposalId: string,
  userId?: string,
): Promise<{ moved: boolean }> {
  const proposal = await getProposal(proposalId);
  if (!proposal) throw new NotFoundError("Proposta não encontrada");
  if (proposal.status !== "REJECTED") {
    throw new BadRequestError(
      "Só é possível renegociar uma proposta recusada.",
    );
  }
  if (!proposal.dealId) {
    throw new BadRequestError(
      "Esta proposta não está vinculada a um negócio no CRM.",
    );
  }
  // Hotfix final PR 8 (item 1): `deriveCanonicalProposal` nunca elege uma
  // REJECTED como canônica (status terminal, por construção) — o estado
  // persistido correto pra "esta é a Proposal atual deste Deal, mesmo
  // rejeitada" é `isCurrent`, setado só no repositório (nunca inferido
  // aqui nem confiado só da UI). Checagem rápida pro caso comum — a
  // AUTORITATIVA (sob o lock do Deal, releitura fresca) acontece dentro
  // de `moveDealToRenegotiation` via `requireRejectedAndCurrent`.
  if (!proposal.isCurrent) {
    throw new BadRequestError(
      "Só é possível renegociar a proposta atual deste negócio.",
    );
  }
  const currentSiblingsCount = await prisma.proposal.count({
    where: {
      dealId: proposal.dealId,
      tenantId: proposal.tenantId,
      space: proposal.space,
      deletedAt: null,
      isCurrent: true,
    },
  });
  if (currentSiblingsCount !== 1) {
    throw new ConflictError(
      "Estado inconsistente das propostas deste negócio — recarregue e tente novamente.",
    );
  }
  return moveDealToRenegotiation(
    proposal.dealId,
    proposal.tenantId,
    proposal.space as SpaceId,
    {
      proposalId: proposal.id,
      proposalTitle: proposal.title,
      armRecoveryDeadline: false,
      requireCanonicalProposal: false,
      requireRejectedAndCurrent: true,
      userId,
    },
  );
}

export const PROPOSAL_EXPIRED_MESSAGE =
  "Esta proposta não está mais disponível porque o prazo de validade expirou. Peça um novo envio à nossa equipe.";

export const PROPOSAL_UPDATED_MESSAGE =
  "Esta proposta foi atualizada depois que você abriu a página. Recarregue para ver a versão atual antes de responder.";

/**
 * Aceite/recusa público auditado (§13) — valida a transição de estado antes
 * de aplicar, captura IP/user-agent/versão vigente no momento e, no aceite,
 * a forma de pagamento escolhida (afeta o valor efetivamente cobrado via
 * resolveInitialCharge). Lança BadRequestError quando a
 * proposta não pode mais ser respondida (expirada ou já decidida).
 */
/**
 * Anexa o próximo passo do cliente (pagar / assinar / nada) ao DTO devolvido
 * no aceite. Derivado do estado real; falha na leitura nunca desfaz o aceite.
 */
async function withNextStep(dto: ProposalDTO): Promise<ProposalDTO> {
  try {
    const nextStep: NextStep = await resolveProposalNextStep(dto);
    return { ...dto, nextStep };
  } catch (err) {
    console.error(
      "[propostas] não foi possível resolver o próximo passo:",
      err,
    );
    return { ...dto, nextStep: { kind: "NONE", url: null } };
  }
}

export async function acceptOrDeclineProposal(
  shareToken: string,
  action: "ACCEPT" | "DECLINE",
  audit: {
    ip: string | null;
    userAgent: string | null;
    paymentMethod: string | null;
    /** Versão que a página pública mostrou ao cliente. Ausente em página
     *  aberta antes desta versão do sistema — aí vale a versão lida aqui. */
    expectedVersion?: number;
  },
): Promise<ProposalDTO> {
  const proposal = await getProposalByShareToken(shareToken);
  if (!proposal) throw new NotFoundError("Proposta não encontrada");
  const { timezone } = await getBusinessHours();

  // Validade vencida vale mesmo que ninguém tenha marcado a proposta como
  // EXPIRADA ainda: quem transiciona o status é a página pública ou a rotina
  // agendada, e entre um e outro havia uma janela em que uma proposta fora do
  // prazo ainda podia ser aceita — e aceite gera contrato.
  if (isExpired(proposal.validUntil, new Date(), timezone)) {
    await markExpiredIfPastDue(proposal);
    throw new BadRequestError(PROPOSAL_EXPIRED_MESSAGE);
  }

  const targetStatus: ProposalStatus =
    action === "ACCEPT" ? "ACCEPTED" : "REJECTED";
  if (!canTransition(proposal.status, targetStatus)) {
    // Aceite repetido (duplo clique, refresh, duas abas, replay): a proposta já
    // está aceita — devolve 200 com o MESMO próximo passo, sem regravar a trilha
    // do 1º aceite nem repetir automação/evento (FIX.12). Se a criação da
    // Invoice avulsa falhou na tentativa anterior, este clique completa só o
    // que faltou (idempotente: lock + índice único). Reparar um Contract
    // recorrente faltante continua sendo papel do reconciliador em lote
    // (`comercial/reconciliacao.ts`), nunca do 2º clique no link público.
    if (
      action === "ACCEPT" &&
      (proposal.status === "ACCEPTED" || proposal.status === "COMPLETED")
    ) {
      const space = isSpaceId(proposal.space) ? proposal.space : "marketing";
      if (
        proposal.status === "ACCEPTED" &&
        !hasAnyRecurringItem(proposal.items)
      ) {
        try {
          await ensureAcceptedProposalArtifacts(proposal, space);
        } catch (err) {
          // O aceite já vale; a pendência segue para o reconciliador.
          console.error("[propostas] reparo no aceite repetido falhou:", err);
        }
      }
      return withNextStep(proposal);
    }
    throw new BadRequestError(
      proposal.status === "EXPIRED"
        ? PROPOSAL_EXPIRED_MESSAGE
        : "Esta proposta já foi respondida e não pode ser alterada.",
    );
  }

  // Forma de pagamento: só o que o snapshot comercial habilita (400 senão). O
  // desconto Pix vale SOMENTE para Pix (calculado no servidor).
  if (
    action === "ACCEPT" &&
    audit.paymentMethod != null &&
    !isPaymentMethodAllowed(
      proposal.commercialTermsSnapshot,
      audit.paymentMethod,
    )
  ) {
    throw new BadRequestError(
      "Forma de pagamento não disponível para esta proposta.",
    );
  }

  // Editada depois que o cliente abriu a página: a resposta seria sobre um
  // conteúdo que ele não viu. No aceite, `updateProposal` repete a checagem
  // sob o claim (versão no WHERE).
  if (
    audit.expectedVersion !== undefined &&
    audit.expectedVersion !== proposal.version
  ) {
    throw new BadRequestError(PROPOSAL_UPDATED_MESSAGE);
  }

  const space = isSpaceId(proposal.space) ? proposal.space : "marketing";
  try {
    const updated = await updateProposal(
      proposal.id,
      { status: targetStatus },
      undefined,
      space,
      action === "ACCEPT"
        ? {
            acceptedAt: new Date(),
            acceptedIp: audit.ip,
            acceptedUserAgent: audit.userAgent,
            acceptedVersion: proposal.version,
            paymentMethod: audit.paymentMethod,
          }
        : undefined,
      timezone,
    );
    return action === "ACCEPT" ? withNextStep(updated) : updated;
  } catch (err) {
    // Perdeu a corrida do claim para OUTRO aceite: a proposta está aceita —
    // 200 com o mesmo próximo passo (a vencedora cuida dos efeitos). Qualquer
    // outra causa (recusa concorrente, edição, prazo) segue como erro.
    if (action === "ACCEPT") {
      const fresh = await getProposalByShareToken(shareToken);
      if (
        fresh &&
        (fresh.status === "ACCEPTED" || fresh.status === "COMPLETED") &&
        fresh.acceptedVersion === proposal.version
      ) {
        if (!hasAnyRecurringItem(fresh.items)) {
          try {
            // Serializa no lock da vencedora: devolve só depois de a fatura existir.
            await ensureAcceptedProposalArtifacts(fresh, space);
          } catch (repairErr) {
            console.error(
              "[propostas] reparo no aceite concorrente falhou:",
              repairErr,
            );
          }
        }
        return withNextStep(fresh);
      }
    }
    // O prazo pode terminar entre a checagem acima e o claim condicional
    // (que também exige validade). Se a proposta segue sem resposta, ou a
    // rotina de expiração venceu a corrida, a causa real é o prazo.
    if (isExpired(proposal.validUntil, new Date(), timezone)) {
      const fresh = await getProposalByShareToken(shareToken);
      if (
        fresh &&
        (isAwaitingAcceptance(fresh.status) || fresh.status === "EXPIRED")
      ) {
        await markExpiredIfPastDue(fresh);
        throw new BadRequestError(PROPOSAL_EXPIRED_MESSAGE);
      }
    }
    throw err;
  }
}

/**
 * Cria um negócio no CRM (estágio Proposta Enviada) a partir de uma proposta
 * — usado tanto pelo registro manual (registerInCrm) quanto pela criação
 * automática a partir de uma simulação (createProposalFromQuote). `source` é
 * a única diferença de regra intencional entre os dois fluxos; os demais
 * campos só mudam de onde são lidos (proposta já existente vs. dados ainda
 * em memória durante a criação).
 */
async function createDealFromProposal(
  input: {
    title: string;
    clientId?: string;
    estimatedValue: number;
    interest?: string;
    source: string;
  },
  userId?: string,
  spaceOverride?: SpaceId,
) {
  return createDeal(
    {
      title: input.title,
      clientId: input.clientId,
      stage: "PROPOSAL_SENT",
      estimatedValue: input.estimatedValue,
      interest: input.interest,
      source: input.source,
    },
    userId,
    spaceOverride,
  );
}

/** Cria um negócio no CRM (estágio Proposta Enviada) a partir da proposta. */
export async function registerInCrm(id: string): Promise<{ dealId: string }> {
  const proposal = await getProposal(id);
  if (!proposal) throw new NotFoundError("Proposta não encontrada");

  const deal = await createDealFromProposal({
    title: proposal.title,
    clientId: proposal.clientId ?? undefined,
    estimatedValue: proposal.total,
    interest: proposal.items.map((i) => i.name).join(", ") || undefined,
    source: "Proposta",
  });

  await prisma.proposal.update({
    where: { id },
    // Só transiciona para SENT se ainda estivesse em DRAFT — vincular ao CRM
    // não deveria reverter uma proposta já VIEWED/ACCEPTED/REJECTED/EXPIRED
    // de volta para SENT (bug corrigido na Fase 7).
    data: {
      dealId: deal.id,
      ...(proposal.status === "DRAFT" ? { status: "SENT" } : {}),
    },
  });
  return { dealId: deal.id };
}

// ======================= LeadForge Precifica (Fase 4) =======================

/**
 * Dispara a automação N8N do evento (created/approved/accepted). Nunca lança —
 * o gatilho de negócio não pode falhar por causa de automação/N8N fora do ar
 * (mesmo padrão de triggerAutomationsByType em automacoes/repository).
 * Passa um payload enxuto — o snapshot completo fica no banco pra quem quiser
 * consumir via API depois.
 */
async function notifyProposalEvent(
  type: string,
  space: string,
  p: ProposalDTO,
): Promise<void> {
  try {
    await triggerAutomationsByType(space as SpaceId, type, {
      id: p.id,
      title: p.title,
      total: p.total,
      status: p.status,
      clientId: p.clientId,
      clientName: p.clientName,
      shareToken: p.shareToken,
      version: p.version,
      requiresApproval: p.requiresApproval,
      approvedAt: p.approvedAt,
      calculationSummary: p.calculationSnapshot
        ? {
            hours: p.calculationSnapshot.hours,
            selectedTier: p.calculationSnapshot.selectedTier,
            finalPrice: p.calculationSnapshot.finalPrice,
            effectiveMargin: p.calculationSnapshot.effectiveMargin,
          }
        : null,
    });
  } catch {
    // silencioso — não bloqueia a ação principal.
  }
}

/** Reduz o resultado da simulação ao retrato congelado da proposta (§23.3). */
function toCalcSnapshot(r: SimulationResult): QuoteCalculationSnapshot {
  return {
    hours: r.hours,
    hourlyCost: r.hourlyCost,
    totalCost: r.totalCost,
    prices: r.prices,
    margins: r.margins,
    taxRate: r.taxRate,
    commission: r.commission,
    slaPct: r.slaPct,
    selectedTier: r.selectedTier,
    selectedPrice: r.selectedPrice,
    discount: r.discount,
    finalPrice: r.finalPrice,
    effectiveMargin: r.effectiveMargin,
    requiresApproval: r.requiresApproval,
    context: r.context,
  };
}

/** Grava uma versão congelada da proposta (§24). Idempotência por (proposal,
 *  version) fica a cargo de quem chama — cada bump de versão grava uma vez. */
function proposalVersionSnapshot(
  p: ProposalDTO,
): ProposalVersionDTO["snapshot"] {
  const billingPlan = validatedBillingPlanForProposal(p);
  return {
    title: p.title,
    total: p.total,
    discount: p.discount,
    status: p.status,
    items: p.items,
    calculationSnapshot: p.calculationSnapshot,
    billingPlanVersion: p.billingPlanVersion,
    contractTermMonths: p.contractTermMonths,
    recurringCadenceMonths: p.recurringCadenceMonths,
    setupInstallmentCount: p.setupInstallmentCount,
    setupInstallmentCadenceMonths: p.setupInstallmentCadenceMonths,
    commercialTermsSnapshot: p.commercialTermsSnapshot,
    ...(billingPlan ? { billingPlan } : {}),
  };
}

async function recordVersion(p: ProposalDTO, userId?: string): Promise<void> {
  await prisma.proposalVersion.create({
    data: {
      tenantId: TENANT_ID,
      proposalId: p.id,
      version: p.version,
      snapshot: proposalVersionSnapshot(p) as unknown as Prisma.InputJsonValue,
      createdById: userId ?? null,
    },
  });
}

async function freezeSentVersion(
  p: ProposalDTO,
  userId?: string,
): Promise<void> {
  const result = await prisma.proposalVersion.updateMany({
    where: { proposalId: p.id, version: p.version },
    data: {
      snapshot: proposalVersionSnapshot(p) as unknown as Prisma.InputJsonValue,
    },
  });
  if (result.count === 0) await recordVersion(p, userId);
}

/**
 * Gera uma proposta a partir de uma simulação (Fase 4). Re-executa o motor no
 * servidor (autoritativo — não confia no preço vindo do cliente), congela o
 * retrato do cálculo e cria a proposta com um único item pelo preço final.
 * Marca requiresApproval quando a margem final ficou abaixo da mínima.
 */
export async function createProposalFromQuote(
  input: { title: string; dealId?: string; sim: SimulationInput },
  userId?: string,
  spaceOverride?: SpaceId,
): Promise<ProposalDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const result = await simulate(input.sim);
  // `space` já reflete corretamente sessão humana (painel) OU o override
  // explícito da rota de máquina (N8N) — nunca depende de cookie/sessão
  // pra funcionar nos dois contextos (§4). `clientId` devolvido é o
  // REALMENTE resolvido (vem do Deal quando `dealId` é dado sem
  // `sim.clientId` explícito) — nunca `input.sim.clientId ?? null` direto,
  // senão a Proposal criada podia ficar sem cliente mesmo com o gate tendo
  // aprovado o cliente do Deal (revisão de PR).
  const { clientId } = await assertProposalQualification({
    tenantId: TENANT_ID,
    space,
    dealId: input.dealId,
    clientId: input.sim.clientId,
  });
  await assertClientNotBlocked(clientId);

  const item: ProposalItem = {
    kind: "service",
    refId: input.sim.serviceId ?? "",
    name: result.serviceName ?? input.title,
    price: result.finalPrice,
    description: null,
    billingType: "ONE_TIME",
  };

  // Integração CRM (Fase 6): se veio um cliente mas nenhum dealId, cria um
  // Deal automaticamente no estágio PROPOSAL_SENT — a proposta nasce ligada ao
  // funil sem exigir passo manual. Falha silenciosa: proposta é a fonte da
  // verdade. `clientId` aqui é sempre não-nulo quando `!dealId` — o gate
  // acima já bloqueou (regra C) o caso de nem dealId nem clientId.
  let dealId = input.dealId || null;
  if (!dealId) {
    if (!clientId) {
      throw new BadRequestError(
        "Não é possível gerar uma proposta sem cliente vinculado.",
      );
    }
    try {
      const deal = await createDealFromProposal(
        {
          title: input.title,
          clientId,
          estimatedValue: result.finalPrice,
          interest: result.serviceName ?? undefined,
          source: "Precifica",
        },
        undefined,
        spaceOverride,
      );
      dealId = deal.id;
    } catch {
      // silencioso
    }
  }

  // PR 6 (decisão 4/5): mesma regra de `createProposal` — 1ª Proposal do
  // Deal vira atual automaticamente; 2ª+ não vira sozinha.
  const p = await prisma.$transaction(
    async (tx) => {
      if (dealId)
        await acquireProposalCurrentLock(tx, TENANT_ID, space, dealId);
      const created = await tx.proposal.create({
        data: {
          tenantId: TENANT_ID,
          space,
          clientId,
          dealId,
          shareToken: randomUUID(),
          title: input.title,
          items: [item] as unknown as Prisma.InputJsonValue,
          discount: null,
          total: result.finalPrice,
          status: "DRAFT",
          calculationSnapshot: toCalcSnapshot(
            result,
          ) as unknown as Prisma.InputJsonValue,
          requiresApproval: result.requiresApproval,
          validUntil: defaultValidUntil(),
          createdById: userId ?? null,
        },
        include: includeRelations,
      });
      if (dealId) {
        const othersCount = await tx.proposal.count({
          where: {
            dealId,
            tenantId: TENANT_ID,
            space,
            deletedAt: null,
            id: { not: created.id },
          },
        });
        if (othersCount === 0) {
          await setCurrentProposal(tx, TENANT_ID, space, dealId, created.id);
          return { ...created, isCurrent: true };
        }
      }
      return created;
    },
    { timeout: 15_000 },
  );
  const dto = toProposalDTO(p);
  await recordVersion(dto, userId);
  await notifyProposalEvent(PROPOSAL_CREATED_AUTOMATION_TYPE, space, dto);
  return dto;
}

/** Aprova uma proposta que exigia liberação (margem < mínima). Admin-only na
 *  rota. Registra quem e quando (§2.2). */
export async function approveProposal(
  id: string,
  userId?: string,
): Promise<ProposalDTO> {
  const existing = await getProposal(id);
  if (!existing) throw new NotFoundError("Proposta não encontrada");
  const p = await prisma.proposal.update({
    where: { id },
    data: { approvedAt: new Date(), approvedById: userId ?? null },
    include: includeRelations,
  });
  const dto = toProposalDTO(p);
  await notifyProposalEvent(
    PROPOSAL_APPROVED_AUTOMATION_TYPE,
    existing.space,
    dto,
  );
  return dto;
}

/** Lança horas/custos realizados de uma proposta (Fase 5 — rentabilidade). */
export async function updateProposalActuals(
  id: string,
  input: { realizedHours?: number | null; realizedCost?: number | null },
): Promise<ProposalDTO> {
  const existing = await getProposal(id);
  if (!existing) throw new NotFoundError("Proposta não encontrada");
  const p = await prisma.proposal.update({
    where: { id },
    data: {
      ...(input.realizedHours !== undefined
        ? { realizedHours: input.realizedHours }
        : {}),
      ...(input.realizedCost !== undefined
        ? { realizedCost: input.realizedCost }
        : {}),
    },
    include: includeRelations,
  });
  return toProposalDTO(p);
}

function toVersionDTO(
  v: ProposalVersion & { proposal?: { title: string } | null },
): ProposalVersionDTO {
  return {
    id: v.id,
    proposalId: v.proposalId,
    version: v.version,
    snapshot: v.snapshot as unknown as ProposalVersionDTO["snapshot"],
    createdAt: v.createdAt.toISOString(),
    proposalTitle: v.proposal?.title,
  };
}

/**
 * Histórico de versões de UMA proposta (mais recente primeiro).
 *
 * Corrige um IDOR (hotfix PR 6-0): antes filtrava só por `proposalId` +
 * `tenantId` — nunca por `space` — deixando qualquer usuário autenticado
 * ler o histórico de versão (título/itens/total/desconto/cálculo) de uma
 * proposta de OUTRO space só sabendo/adivinhando o id. `getProposal` já
 * resolve `space` no servidor (sessão, nunca o browser) e escopa
 * `id+tenantId+space+deletedAt:null` — reaproveitado aqui em vez de
 * duplicar a mesma regra de escopo.
 */
export async function listProposalVersions(
  proposalId: string,
): Promise<ProposalVersionDTO[]> {
  const proposal = await getProposal(proposalId);
  if (!proposal) throw new NotFoundError("Proposta não encontrada");

  const rows = await prisma.proposalVersion.findMany({
    where: { proposalId, tenantId: TENANT_ID },
    orderBy: { version: "desc" },
  });
  return rows.map((v) => toVersionDTO(v));
}

/** Histórico global de versões (para Configurações). */
export async function listAllProposalVersions(
  limit = 100,
): Promise<ProposalVersionDTO[]> {
  const rows = await prisma.proposalVersion.findMany({
    where: { tenantId: TENANT_ID },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { proposal: { select: { title: true } } },
  });
  return rows.map((v) => toVersionDTO(v));
}

/** Texto formatado da proposta (para WhatsApp/e-mail). */
export function buildProposalText(p: ProposalDTO): string {
  const lines: string[] = [];
  lines.push(`*Proposta — ${p.title}*`);
  if (p.clientName) lines.push(`Cliente: ${p.clientName}`);
  lines.push("");
  for (const it of p.items) {
    lines.push(`• ${it.name} — ${brl.format(it.price)}`);
  }
  lines.push("");
  if (p.discount && p.discount > 0) {
    const gross = p.items.reduce((acc, i) => acc + i.price, 0);
    lines.push(`Desconto: ${p.discount}% (-${brl.format(gross - p.total)})`);
  }
  lines.push(`*Total: ${brl.format(p.total)}*`);
  if (p.validUntil) {
    lines.push(
      `Válida até ${new Date(p.validUntil).toLocaleDateString("pt-BR", {
        timeZone: "UTC",
      })}`,
    );
  }
  if (p.notes) {
    lines.push("");
    lines.push(p.notes);
  }
  return lines.join("\n");
}
