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
 */

import { prisma } from "@/lib/prisma";
import type { SpaceId } from "@/lib/spaces/config";
import { isSpaceId } from "@/lib/spaces/config";
import { cancelContract } from "@/lib/contratos/repository";
import { logCommercialEvent } from "./eventos";

const TENANT_ID = "leadforge";

export interface ExpirationSweepResult {
  /** Propostas que venceram sem aceite. */
  expiredProposals: number;
  /** Contratos cancelados por falta de assinatura no prazo. */
  expiredContracts: number;
  /** Cobranças pendentes canceladas junto com os contratos acima. */
  cancelledInvoices: number;
  errors: string[];
}

export async function runExpirationSweep(
  now: Date = new Date(),
): Promise<ExpirationSweepResult> {
  const result: ExpirationSweepResult = {
    expiredProposals: 0,
    expiredContracts: 0,
    cancelledInvoices: 0,
    errors: [],
  };

  // (a) Propostas no ar (enviada/visualizada) com validade vencida.
  const staleProposals = await prisma.proposal.findMany({
    where: {
      tenantId: TENANT_ID,
      deletedAt: null,
      status: { in: ["SENT", "VIEWED"] },
      validUntil: { not: null, lt: now },
    },
    select: { id: true, title: true, space: true },
  });

  for (const proposal of staleProposals) {
    try {
      await prisma.proposal.update({
        where: { id: proposal.id },
        data: { status: "EXPIRED" },
      });
      result.expiredProposals++;
      await logCommercialEvent({
        space: proposal.space,
        type: "proposal.expired",
        message: `Proposta "${proposal.title}" expirou sem aceite. Processo encerrado: nenhum contrato ou cobrança foi gerado.`,
        proposalId: proposal.id,
      });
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

  return result;
}
