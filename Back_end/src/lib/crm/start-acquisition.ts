/**
 * Entrada ÚNICA de aquisição (PR 4E.3): cria ou reaproveita o Deal de
 * Aquisição Digital de um cliente para um pacote, com lock e snapshot da
 * venda. Toda origem (formulário do site TRIAL/DIRECT/PROPOSAL/CUSTOM_URL,
 * conversão de Prospecção) termina no mesmo Deal/ciclo de vida.
 *
 * Idempotência: `pg_advisory_xact_lock` por tenant+espaço+cliente+pacote — dois
 * cliques, um reload e duas abas disputam a mesma chave e o segundo reaproveita
 * o Deal aberto (não WON/LOST). Sem janela de tempo: um Deal aberto do mesmo
 * cliente+pacote é sempre o mesmo negócio.
 *
 * O preço nunca vem do navegador: `resolveSitePackagePrice` lê o banco e o
 * valor FICA CONGELADO em `Deal.metadata.purchase` (preço, período, add-ons
 * incluídos). Mudar o catálogo depois não repreça uma venda já iniciada.
 *
 * Modos:
 * - TRIAL  → etapa `teste_7_dias`, datas do teste, boas-vindas do ciclo;
 * - DIRECT → etapa `checkout_iniciado` (compra direta; só com a trava do 4E);
 * - LEAD   → etapa inicial do funil padrão (proposta / link externo).
 */

import { Prisma, type PipelineStage } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  findUniqueActiveStageBySlug,
  getDefaultPipeline,
} from "@backend/lib/crm/pipelines/repository";
import {
  CHECKOUT_STAGE_SLUG,
  LIFECYCLE_POLICY,
} from "@backend/lib/ciclo-vida/types";
import { startCustomerTrial } from "@backend/lib/ciclo-vida/repository";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import {
  resolveSitePackagePrice,
  type SitePackageWithCombo,
} from "@backend/lib/sitePackages/dto";
import { SITE_PACKAGE_CATEGORY_LABELS } from "@backend/lib/sitePackages/types";
import type { ProposalAddonSnapshot } from "@backend/lib/propostas/types";
import type { AcquisitionAttribution } from "./acquisition-attribution";

export type AcquisitionMode = "TRIAL" | "DIRECT" | "LEAD";

/** Venda congelada no Deal (`Deal.metadata.purchase`). */
export interface PurchaseSnapshot {
  version: 1;
  sitePackageId: string;
  packageName: string;
  packageSlug: string;
  /** Valor AUTORITATIVO do servidor no momento da intenção. */
  price: number | null;
  pricePeriod: "MONTHLY" | "YEARLY" | "ONE_TIME";
  comboId: string | null;
  /** Add-ons INCLUÍDOS no pacote (viram entitlement na ativação, 4E.7). */
  addons: ProposalAddonSnapshot[];
  capturedAt: string;
}

type Db = Prisma.TransactionClient | typeof prisma;

export async function buildPurchaseSnapshot(
  db: Db,
  pkg: SitePackageWithCombo,
  now: Date,
): Promise<PurchaseSnapshot> {
  const links = pkg.comboId
    ? await db.comboExternalAddon.findMany({
        where: {
          comboId: pkg.comboId,
          tenantId: pkg.tenantId,
          space: pkg.space,
          saleMode: "INCLUDED",
        },
        include: {
          externalAddon: {
            select: {
              id: true,
              featureKey: true,
              commercialName: true,
              saleBillingPeriod: true,
            },
          },
        },
        orderBy: { createdAt: "asc" },
      })
    : [];
  return {
    version: 1,
    sitePackageId: pkg.id,
    packageName: pkg.name,
    packageSlug: pkg.slug,
    price: resolveSitePackagePrice(pkg),
    pricePeriod: pkg.pricePeriod,
    comboId: pkg.comboId,
    addons: links.map((link) => ({
      externalAddonId: link.externalAddon.id,
      commercialName: link.externalAddon.commercialName,
      featureKey: link.externalAddon.featureKey,
      sourceType: "COMBO" as const,
      sourceId: pkg.comboId as string,
      saleMode: "INCLUDED" as const,
      quantity: Number(link.quantity),
      saleBillingPeriod: link.externalAddon.saleBillingPeriod,
    })),
    capturedAt: now.toISOString(),
  };
}

export interface StartAcquisitionInput {
  tenantId: string;
  space: string;
  client: { id: string; name: string; whatsapp: string | null };
  pkg: SitePackageWithCombo;
  mode: AcquisitionMode;
  attribution: AcquisitionAttribution;
  /** Rótulo humano legado de `Deal.source` (a UI o filtra por igualdade). */
  sourceLabel: string;
  consent: {
    marketingConsent: boolean;
    fbc?: string;
    fbp?: string;
    pageUrl?: string;
    ip?: string;
    userAgent?: string;
  };
  now?: Date;
}

export interface StartAcquisitionResult {
  dealId: string;
  created: boolean;
  trialStartedAt: Date | null;
  price: number | null;
}

function acquisitionLockKey(input: StartAcquisitionInput): string {
  return `acquisition:${input.tenantId}:${input.space}:${input.client.id}:${input.pkg.id}`;
}

function asRecord(value: Prisma.JsonValue | null): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function startAcquisition(
  input: StartAcquisitionInput,
): Promise<StartAcquisitionResult> {
  const { tenantId, space, client, pkg, mode, attribution, consent } = input;
  const now = input.now ?? new Date();
  const categoryLabel = SITE_PACKAGE_CATEGORY_LABELS[pkg.category];
  const trialDays = pkg.trialDays ?? LIFECYCLE_POLICY.defaultTrialDays;
  const price = resolveSitePackagePrice(pkg);

  // Etapa de destino ANTES da transação (leitura de catálogo do funil).
  let resolvedPipelineId: string;
  let stage: Pick<PipelineStage, "id" | "category"> | null = null;
  if (mode === "TRIAL") {
    const trialStage = await findUniqueActiveStageBySlug(
      tenantId,
      space,
      "teste_7_dias",
    );
    if (trialStage) {
      resolvedPipelineId = trialStage.pipelineId;
      stage = trialStage;
    } else {
      // Espaço sem Aquisição Digital: rede de segurança antiga (funil padrão).
      resolvedPipelineId = (await getDefaultPipeline(tenantId, space)).id;
    }
  } else if (mode === "DIRECT") {
    const checkoutStage = await findUniqueActiveStageBySlug(
      tenantId,
      space,
      CHECKOUT_STAGE_SLUG,
    );
    if (checkoutStage) {
      resolvedPipelineId = checkoutStage.pipelineId;
      stage = checkoutStage;
    } else {
      resolvedPipelineId = (await getDefaultPipeline(tenantId, space)).id;
    }
  } else {
    const pipeline = await getDefaultPipeline(tenantId, space);
    resolvedPipelineId = pipeline.id;
    stage = await prisma.pipelineStage.findFirst({
      where: { pipelineId: pipeline.id, isInitial: true },
    });
  }

  const outcome = await prisma.$transaction(
    async (tx) => {
      const key = acquisitionLockKey(input);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;

      const existing = await tx.deal.findFirst({
        where: {
          tenantId,
          space,
          clientId: client.id,
          sitePackageId: pkg.id,
          deletedAt: null,
          stage: { notIn: ["WON", "LOST"] },
        },
        orderBy: { createdAt: "desc" },
      });

      if (existing) {
        // Consentimento de marketing pode mudar entre as tentativas; fbc/fbp só
        // são guardados com consentimento. Snapshot ausente é completado.
        const metadata = { ...asRecord(existing.metadata) };
        metadata.marketingConsent = consent.marketingConsent;
        if (consent.marketingConsent) {
          if (consent.fbc && !metadata.fbc) metadata.fbc = consent.fbc;
          if (consent.fbp && !metadata.fbp) metadata.fbp = consent.fbp;
        } else {
          delete metadata.fbc;
          delete metadata.fbp;
        }
        if (!metadata.purchase) {
          metadata.purchase = await buildPurchaseSnapshot(tx, pkg, now);
        }
        await tx.deal.update({
          where: { id: existing.id },
          data: { metadata: metadata as Prisma.InputJsonValue },
        });
        return {
          dealId: existing.id,
          created: false,
          trialStartedAt: existing.trialStartedAt,
        };
      }

      const isTrial = mode === "TRIAL";
      const purchase = await buildPurchaseSnapshot(tx, pkg, now);
      const deal = await tx.deal.create({
        data: {
          tenantId,
          space,
          title: `${categoryLabel}: ${pkg.name} — ${client.name}`,
          clientId: client.id,
          stage: stage?.category ?? "NEW_LEAD",
          pipelineId: resolvedPipelineId,
          stageId: stage?.id,
          estimatedValue: price ?? undefined,
          source: input.sourceLabel,
          interest: pkg.name,
          sitePackageId: pkg.id,
          comboId: pkg.comboId,
          utmSource: attribution.utm.utmSource,
          utmMedium: attribution.utm.utmMedium,
          utmCampaign: attribution.utm.utmCampaign,
          utmContent: attribution.utm.utmContent,
          utmTerm: attribution.utm.utmTerm,
          trialStartedAt: isTrial ? now : undefined,
          trialEndsAt: isTrial
            ? new Date(now.getTime() + trialDays * 86_400_000)
            : undefined,
          nextAction: isTrial
            ? `Acompanhar teste grátis de ${trialDays} dias (${pkg.name})`
            : mode === "DIRECT"
              ? `Acompanhar checkout de ${pkg.name} (aguardando o pagamento)`
              : pkg.ctaType === "CUSTOM_URL"
                ? `Acompanhar lead redirecionado (${pkg.name})`
                : `Entrar em contato pelo WhatsApp: ${client.whatsapp ?? ""}`,
          metadata: {
            pageUrl: consent.pageUrl ?? null,
            ip: consent.ip ?? null,
            userAgent: consent.userAgent ?? null,
            marketingConsent: consent.marketingConsent,
            fbc: consent.marketingConsent ? (consent.fbc ?? null) : null,
            fbp: consent.marketingConsent ? (consent.fbp ?? null) : null,
            attribution: { origin: attribution.origin },
            purchase,
          } as unknown as Prisma.InputJsonValue,
        },
      });

      if (mode === "DIRECT") {
        await recordCommercialEventTx(tx, {
          tenantId,
          space,
          type: "checkout.started",
          message: `Checkout iniciado: ${pkg.name}.`,
          dealId: deal.id,
          metadata: { sitePackageId: pkg.id, origin: attribution.origin },
        });
      }
      return {
        dealId: deal.id,
        created: true,
        trialStartedAt: deal.trialStartedAt,
      };
    },
    { timeout: 15_000 },
  );

  // Marco do teste + boas-vindas: idempotente (marco `lifecycle.trial_started`)
  // e nunca lança — o formulário público conclui mesmo se o e-mail falhar.
  if (mode === "TRIAL" && outcome.trialStartedAt) {
    await startCustomerTrial(outcome.dealId, { now });
  }

  return { ...outcome, price };
}
