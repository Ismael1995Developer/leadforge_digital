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

import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import { acquireStageTransitionLock } from "@backend/lib/crm/stage-lock";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import {
  CHECKOUT_STAGE_SLUG,
  LIFECYCLE_POLICY,
  LIFECYCLE_STAGE_SLUG,
} from "@backend/lib/ciclo-vida/types";
import { startCustomerTrial } from "@backend/lib/ciclo-vida/repository";
import { resolveSitePackagePrice } from "@backend/lib/sitePackages/dto";
import { buildPurchaseSnapshot } from "@backend/lib/crm/start-acquisition";
import type { Prisma } from "@prisma/client";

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
          metadata: true,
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
      // Mesma venda congelada do self-service (`startAcquisition`): preço,
      // período e add-ons incluídos no momento da conversão; origem
      // PROSPECCAO quando o negócio ainda não tinha atribuição.
      const currentMetadata =
        deal.metadata &&
        typeof deal.metadata === "object" &&
        !Array.isArray(deal.metadata)
          ? (deal.metadata as Record<string, unknown>)
          : {};
      const purchase = await buildPurchaseSnapshot(tx, sitePackage, new Date());
      await tx.deal.update({
        where: { id: deal.id },
        data: {
          pipelineId: target.pipelineId,
          stageId: target.id,
          stage: target.category,
          position,
          sitePackageId: sitePackage.id,
          estimatedValue: price,
          metadata: {
            ...currentMetadata,
            attribution: currentMetadata.attribution ?? {
              origin: "PROSPECCAO",
            },
            purchase,
          } as unknown as Prisma.InputJsonValue,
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

export interface StartConvertedTrialResult {
  dealId: string;
  trialStartedAt: string;
  trialEndsAt: string;
  trialDays: number;
}

/**
 * Inicia o teste grátis de um negócio convertido (PR 4E.10): sai de "Checkout
 * iniciado" para "Teste 7 dias" com as datas do teste, e o ciclo de vida
 * registra o marco e as boas-vindas (`startCustomerTrial`, idempotente). É a
 * mesma saída que o formulário do site faz no TRIAL — os fluxos de
 * Prospecção, site e admin terminam no mesmo Deal/ciclo.
 *
 * Tudo decidido sob o lock do Deal: o duplo clique recebe 409. Os dias vêm
 * do pacote (`trialDays`) ou da política do ciclo — nunca do navegador.
 */
export async function startTrialForAcquisitionDeal(input: {
  dealId: string;
  userId?: string;
}): Promise<StartConvertedTrialResult> {
  const [tenantId, space] = await Promise.all([
    getCurrentTenantId(),
    getActiveSpaceId(),
  ]);
  const now = new Date();

  const result = await prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, tenantId, space, input.dealId);

      const deal = await tx.deal.findFirst({
        where: { id: input.dealId, tenantId, space, deletedAt: null },
        select: {
          id: true,
          clientId: true,
          stage: true,
          pipelineId: true,
          trialStartedAt: true,
          sitePackage: { select: { name: true, trialDays: true } },
          pipelineStage: { select: { slug: true } },
        },
      });
      if (!deal) throw new NotFoundError("Negócio não encontrado.");
      if (!deal.clientId) {
        throw new BadRequestError(
          "Vincule um cliente ao negócio antes de iniciar o teste.",
        );
      }
      if (deal.stage === "WON" || deal.stage === "LOST") {
        throw new BadRequestError(
          "Negócio ganho ou perdido não pode iniciar teste.",
        );
      }
      if (deal.trialStartedAt) {
        throw new ConflictError("O teste deste negócio já foi iniciado.");
      }
      if (deal.pipelineStage?.slug !== CHECKOUT_STAGE_SLUG) {
        throw new BadRequestError(
          'Só um negócio em "Checkout iniciado" pode iniciar o teste.',
        );
      }
      if (!deal.sitePackage) {
        throw new BadRequestError("O negócio não tem pacote definido.");
      }

      const target = await findUniqueActiveStageBySlug(
        tenantId,
        space,
        LIFECYCLE_STAGE_SLUG.TRIAL,
        undefined,
        undefined,
        tx,
      );
      if (!target || target.pipelineId !== deal.pipelineId) {
        throw new BadRequestError(
          'A etapa "Teste 7 dias" não está configurada neste funil.',
        );
      }

      const trialDays =
        deal.sitePackage.trialDays ?? LIFECYCLE_POLICY.defaultTrialDays;
      const endsAt = new Date(now.getTime() + trialDays * 86_400_000);
      const position = await tx.deal.count({
        where: { stageId: target.id, deletedAt: null },
      });
      await tx.deal.update({
        where: { id: deal.id },
        data: {
          stageId: target.id,
          stage: target.category,
          position,
          trialStartedAt: now,
          trialEndsAt: endsAt,
          nextAction: `Acompanhar teste grátis de ${trialDays} dias (${deal.sitePackage.name})`,
        },
      });
      await recordCommercialEventTx(tx, {
        tenantId,
        space,
        type: "deal.stage_changed",
        message: 'Etapa alterada para "Teste 7 dias" (teste iniciado).',
        dealId: deal.id,
        userId: input.userId,
        metadata: { to: target.id, origin: "start_trial" },
      });
      return { dealId: deal.id, now, endsAt, trialDays };
    },
    { timeout: 15_000 },
  );

  // Marco do teste + boas-vindas (idempotente, nunca lança).
  await startCustomerTrial(result.dealId, { now: result.now });

  return {
    dealId: result.dealId,
    trialStartedAt: result.now.toISOString(),
    trialEndsAt: result.endsAt.toISOString(),
    trialDays: result.trialDays,
  };
}
