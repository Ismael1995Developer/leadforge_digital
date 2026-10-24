/**
 * Rotina de expiração do fluxo comercial (proposta → contrato → cobrança):
 *
 * (a) propostas cujo prazo de validade (7 dias por padrão) terminou sem aceite
 *     → EXPIRADA, encerrando o processo sem contrato nem cobrança;
 * (b) contratos aguardando assinatura há mais de 48h → CANCELADO_POR_EXPIRAÇÃO,
 *     com as cobranças pendentes canceladas junto.
 *
 * Existe como rotina porque os dois prazos vencem sozinhos, sem ninguém abrir
 * link nenhum: a checagem oportunista ao servir a página pública só fecha o
 * caso de quem volta para olhar.
 *
 * Contrato sem `signatureDeadline` (anterior a esta regra) nunca é cancelado
 * aqui — ver `isSignatureExpired`.
 *
 * PR 8 (Rejeição/Expiração/Renegociação): esta é também a rotina que carrega
 * (c) o sweep automático de "Perdido" — negócios em renegociação cuja janela
 * de recuperação de 7 dias venceu sem sinal de recuperação. Nunca um
 * scheduler paralelo: é a MESMA chamada de cron que já existia, só estendida
 * (item 11 do pedido).
 */

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { isSpaceId } from "@backend/lib/spaces/config";
import { cancelContract } from "@backend/lib/contratos/repository";
import {
  expireProposalById,
  EXPIRATION_EFFECTS_LEASE_MS,
} from "@backend/lib/propostas/repository";
import { expireOverdueRecoveryDeals } from "@backend/lib/crm/repository";
import { getBusinessHours } from "@backend/lib/empresa/repository";
import { minValidUntilAt } from "@backend/lib/propostas/status";

const TENANT_ID = "leadforge";

export interface ExpirationSweepResult {
  /** Propostas que venceram sem aceite. */
  expiredProposals: number;
  /** Contratos cancelados por falta de assinatura no prazo. */
  expiredContracts: number;
  /** Cobranças pendentes canceladas junto com os contratos acima. */
  cancelledInvoices: number;
  /** PR 8: negócios movidos automaticamente pra "Perdido" (janela de
   *  recuperação de 7 dias vencida sem recuperação). */
  dealsMovedToLost: number;
  errors: string[];
}

export async function runExpirationSweep(
  now: Date = new Date(),
): Promise<ExpirationSweepResult> {
  const result: ExpirationSweepResult = {
    expiredProposals: 0,
    expiredContracts: 0,
    cancelledInvoices: 0,
    dealsMovedToLost: 0,
    errors: [],
  };

  // (a) Propostas no ar (enviada/visualizada) com validade vencida, MAIS
  // propostas já EXPIRED cujos efeitos críticos ainda não terminaram E cuja
  // lease de claim está livre/vencida (hotfix final PR 8, itens 1/5 — uma
  // execução anterior pode ter marcado EXPIRED e morrido antes de cancelar
  // follow-ups/mover o Deal; sem reprocessar essas, elas ficariam num
  // limbo permanente). Delega pra `expireProposalById` — a MESMA regra
  // autoritativa usada pela página pública (`markExpiredIfPastDue`): a
  // decisão FINAL de quem roda os efeitos continua sendo o claim
  // condicional de lá, nunca esta seleção — este filtro aqui é só um
  // candidato barato, pra não nem tentar chamar `expireProposalById` pra
  // uma Proposal cuja lease outro worker ainda segura de verdade. NUNCA
  // seleciona EXPIRED já processadas (`expirationEffectsAppliedAt`
  // não-nulo) — não varre indefinidamente o que já foi resolvido.
  // Último dia de validade inclusivo, no fuso da empresa (`isExpired`).
  const { timezone } = await getBusinessHours();
  const staleProposals = await prisma.proposal.findMany({
    where: {
      tenantId: TENANT_ID,
      deletedAt: null,
      OR: [
        {
          status: { in: ["SENT", "VIEWED"] },
          validUntil: { not: null, lt: minValidUntilAt(now, timezone) },
        },
        {
          status: "EXPIRED",
          expirationEffectsAppliedAt: null,
          OR: [
            { expirationEffectsClaimedAt: null },
            {
              expirationEffectsClaimedAt: {
                lt: new Date(now.getTime() - EXPIRATION_EFFECTS_LEASE_MS),
              },
            },
          ],
        },
      ],
    },
    select: { id: true, space: true, status: true },
  });

  // Hotfix finalíssimo PR 8 (retry pós-#277): dentre as já EXPIRED (nunca
  // as SENT/VIEWED, que são sempre tentativas novas de verdade —
  // `expireProposalById` nunca bloqueia essas), pré-filtra SÓ o legado
  // genuinamente ambíguo: `proposal.expired` já logado E SEM o marcador
  // `proposal.expiration_processing_started` (Proposal expirada antes do
  // protocolo novo existir). Uma Proposal COM o marcador `started` é
  // sempre candidata — protocolo novo, `expireProposalById` sempre pode
  // retomar os efeitos com segurança, mesmo que `proposal.expired` já
  // exista de uma tentativa anterior interrompida. `expireProposalById`
  // (autoridade final) vai travar o legado ambíguo de qualquer jeito —
  // este filtro só evita a tentativa inútil de reivindicar lease pra algo
  // que sempre volta sem fazer nada, pra não ficar tentando de hora em
  // hora indefinidamente. NUNCA confia só nisto: `expireProposalById`
  // refaz a MESMA checagem sob demanda, é ela quem decide de verdade.
  const alreadyExpiredIds = staleProposals
    .filter((p) => p.status === "EXPIRED")
    .map((p) => p.id);
  const relevantEvents = alreadyExpiredIds.length
    ? await prisma.commercialFlowEvent.findMany({
        where: {
          tenantId: TENANT_ID,
          proposalId: { in: alreadyExpiredIds },
          type: {
            in: ["proposal.expired", "proposal.expiration_processing_started"],
          },
        },
        select: { proposalId: true, type: true },
      })
    : [];
  const proposalIdsWithExpiredEvent = new Set(
    relevantEvents
      .filter((e) => e.type === "proposal.expired")
      .map((e) => e.proposalId),
  );
  const proposalIdsWithStartedMarker = new Set(
    relevantEvents
      .filter((e) => e.type === "proposal.expiration_processing_started")
      .map((e) => e.proposalId),
  );
  const candidates = staleProposals.filter((p) => {
    if (p.status !== "EXPIRED") return true;
    const legacyAmbiguous =
      proposalIdsWithExpiredEvent.has(p.id) &&
      !proposalIdsWithStartedMarker.has(p.id);
    return !legacyAmbiguous;
  });

  for (const proposal of candidates) {
    try {
      if (!isSpaceId(proposal.space)) {
        result.errors.push(
          `proposta ${proposal.id}: espaço "${proposal.space}" inválido — ignorada`,
        );
        continue;
      }
      const wasAlreadyExpired = proposal.status === "EXPIRED";
      const expired = await expireProposalById(proposal.id, proposal.space);
      if (expired?.status === "EXPIRED" && !wasAlreadyExpired) {
        result.expiredProposals++;
      }
    } catch (err) {
      result.errors.push(`proposta ${proposal.id}: ${(err as Error).message}`);
    }
  }

  // (b) Contratos aguardando assinatura com prazo estourado.
  const staleContracts = await prisma.contract.findMany({
    where: {
      tenantId: TENANT_ID,
      deletedAt: null,
      status: "SENT",
      signatureDeadline: { not: null, lt: now },
    },
    select: { id: true, space: true },
  });

  for (const contract of staleContracts) {
    try {
      const cancelled = await cancelContract(contract.id, {
        reason: "expired",
        spaceOverride: isSpaceId(contract.space)
          ? (contract.space as SpaceId)
          : undefined,
      });
      result.expiredContracts++;
      result.cancelledInvoices += cancelled.cancelledInvoices;
    } catch (err) {
      result.errors.push(`contrato ${contract.id}: ${(err as Error).message}`);
    }
  }

  // (c) PR 8 (item 7/11): negócios em renegociação com a janela de
  // recuperação de 7 dias vencida sem sinal de recuperação → "Perdido"
  // automático. `expireOverdueRecoveryDeals` já cuida de lock, releitura
  // fresca e claim condicional por Deal — aqui só agrega o resultado.
  try {
    const swept = await expireOverdueRecoveryDeals(TENANT_ID, now);
    result.dealsMovedToLost += swept.movedToLost;
    result.errors.push(...swept.errors);
  } catch (err) {
    result.errors.push(
      `sweep de negócios em renegociação: ${(err as Error).message}`,
    );
  }

  return result;
}
