/**
 * Converte um negócio de Prospecção (ou outro funil) em cliente de
 * Aquisição Digital: o lead quis o produto (CRM + IA do WhatsApp) e passa a
 * seguir o funil de assinatura, com o pacote escolhido.
 *
 * É uma ação de SERVIDOR, não arrastar o card: o funil de Aquisição Digital
 * tem etapas do ciclo de vida que o CRM recusa mover à mão. Aqui o negócio
 * entra na etapa "Checkout iniciado" — que não é do ciclo: nada é cobrado nem
 * enviado até o cliente iniciar o teste de 7 dias.
 *
 * Reaproveita o que já existe, sem criar estrutura nova: `SitePackage` e
 * `resolveSitePackagePrice` (pacote e preço do site), o lock do Deal
 * (`acquireStageTransitionLock`, o mesmo de toda troca de etapa) e o evento
 * `deal.stage_changed`.
 *
 * Por que não chama `moveDeal`: o pacote, o valor e a troca de funil precisam
 * valer juntos ou nenhum, e a checagem "já foi convertido?" precisa acontecer
 * SOB o lock — com `moveDeal` a segunda de duas conversões simultâneas virava
 * um no-op silencioso e retornava sucesso. Para este destino (etapa aberta,
 * nem Ganho nem Perdido) `moveDeal` não tem efeito pós-commit além do evento
 * de troca de etapa, que é gravado aqui na mesma transação.
 *
 * O MESMO negócio é movido: cliente, contato e histórico seguem juntos. Vale
 * uma vez: depois de convertido o negócio já está em Aquisição Digital e a
 * ação recusa (409), então duplo clique não gera nada em dobro.
 */

import { prisma } from "@/lib/prisma";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { recordCommercialEventTx } from "@/lib/comercial/eventos";
import { acquireStageTransitionLock } from "@/lib/crm/stage-lock";
import { findUniqueActiveStageBySlug } from "@/lib/crm/pipelines/repository";
import { CHECKOUT_STAGE_SLUG } from "@/lib/ciclo-vida/types";
import { resolveSitePackagePrice } from "@/lib/sitePackages/dto";

export interface AcquisitionConversionResult {
  dealId: string;
  pipelineId: string;
  sitePackageId: string;
  sitePackageName: string;
  /** Valor mensal do pacote gravado no negócio. */
  estimatedValue: number;
}

export async function convertDealToAcquisition(input: {
  dealId: string;
  sitePackageId: string;
  userId?: string;
}): Promise<AcquisitionConversionResult> {
  const [tenantId, space] = await Promise.all([
    getCurrentTenantId(),
    getActiveSpaceId(),
  ]);

  // O pacote e o preço são decididos no servidor — nunca vêm do navegador.
  const sitePackage = await prisma.sitePackage.findFirst({
    where: {
      id: input.sitePackageId,
      tenantId,
      space,
      active: true,
      deletedAt: null,
    },
    include: {
      combo: {
        select: {
          id: true,
          name: true,
          idealPrice: true,
          status: true,
          deletedAt: true,
        },
      },
    },
  });
  if (!sitePackage) throw new BadRequestError("Pacote não encontrado.");
  const price = resolveSitePackagePrice(sitePackage);
  if (price === null || !(price > 0)) {
    throw new BadRequestError(
      "O pacote não tem preço definido. Defina o preço antes de converter.",
    );
  }

  return prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, tenantId, space, input.dealId);

      // Tudo relido SOB o lock: o que decide é o estado de agora.
      const deal = await tx.deal.findFirst({
        where: { id: input.dealId, tenantId, space, deletedAt: null },
        select: {
          id: true,
          clientId: true,
          stage: true,
          stageId: true,
          pipelineId: true,
          trialStartedAt: true,
        },
      });
      if (!deal) throw new NotFoundError("Negócio não encontrado.");

      // O ciclo de vida e a cobrança são do CLIENTE: sem cliente vinculado
      // não há a quem cobrar nem a quem avisar.
      if (!deal.clientId) {
        throw new BadRequestError(
          "Vincule um cliente ao negócio antes de convertê-lo em Aquisição Digital.",
        );
      }
      if (deal.stage === "WON" || deal.stage === "LOST") {
        throw new BadRequestError(
          "Negócio ganho ou perdido não pode ser convertido. Reabra-o antes.",
        );
      }

      const target = await findUniqueActiveStageBySlug(
        tenantId,
        space,
        CHECKOUT_STAGE_SLUG,
        undefined,
        undefined,
        tx,
      );
      if (!target) {
        throw new BadRequestError(
          'O funil "Aquisição Digital" não está configurado neste espaço.',
        );
      }
      if (deal.pipelineId === target.pipelineId || deal.trialStartedAt) {
        throw new ConflictError("Este negócio já está em Aquisição Digital.");
      }

      // Entra no fim da coluna de destino.
      const position = await tx.deal.count({
        where: { stageId: target.id, deletedAt: null },
      });
      await tx.deal.update({
        where: { id: deal.id },
        data: {
          pipelineId: target.pipelineId,
          stageId: target.id,
          stage: target.category,
          position,
          sitePackageId: sitePackage.id,
          estimatedValue: price,
        },
      });

      await recordCommercialEventTx(tx, {
        tenantId,
        space,
        type: "deal.stage_changed",
        message: 'Etapa alterada para "Checkout iniciado" (Aquisição Digital).',
        dealId: deal.id,
        userId: input.userId,
        metadata: { from: deal.stageId, to: target.id },
      });
      await recordCommercialEventTx(tx, {
        tenantId,
        space,
        type: "deal.converted_to_acquisition",
        message: `Convertido em Aquisição Digital com o pacote "${sitePackage.name}".`,
        dealId: deal.id,
        userId: input.userId,
        metadata: { sitePackageId: sitePackage.id, price },
      });

      return {
        dealId: deal.id,
        pipelineId: target.pipelineId,
        sitePackageId: sitePackage.id,
        sitePackageName: sitePackage.name,
        estimatedValue: price,
      };
    },
    { timeout: 15_000 },
  );
}
