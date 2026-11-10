/**
 * Sincronizador organização SaaS → negócio do CRM "SaaS Gestão" — Feature-018.2.
 *
 * Cada organização tem NO MÁXIMO um negócio (índice parcial único da 018.1).
 * A etapa do negócio é projeção dos fatos (`deriveSaasCrmStage`); mover o
 * cartão à mão não muda plano, cobrança nem direito, e a próxima sincronização
 * recalcula a etapa.
 *
 * Regras de segurança:
 *  - o negócio é gravado direto, NUNCA por `createDeal`/`moveDealStage`: esses
 *    caminhos disparam n8n, Meta e e-mail da agência. Negócio SaaS não os
 *    aciona (ver também `notifyDealAutomation` e `idle-sweep`);
 *  - a versão `Safe` nunca lança: falha vira evento na trilha e a provisão,
 *    o pagamento e qualquer ação do cliente se completam do mesmo jeito.
 */

import type { DealStage, Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";

import { AGENCY_CRM_SPACE, AGENCY_CRM_TENANT_ID } from "./agency";
import { ensureSaasGestaoPipeline } from "./pipeline";
import { deriveSaasCrmStage, type SaasCrmStageSlug } from "./stage";

type Tx = Prisma.TransactionClient;

export type SyncResult =
  | {
      kind: "synced";
      dealId: string;
      stage: SaasCrmStageSlug;
      created: boolean;
      changed: boolean;
    }
  | { kind: "skipped"; reason: "organization_not_found" };

async function loadFacts(tx: Tx, organizationId: string) {
  const [provision, subscriptions, assignments] = await Promise.all([
    tx.saasProvision.findFirst({
      where: { organizationId },
      select: { id: true },
    }),
    tx.saasSubscription.findMany({
      where: { organizationId },
      select: { status: true, packageCode: true, createdAt: true },
    }),
    tx.saasPackageAssignment.findMany({
      where: { organizationId },
      select: { standing: true, packageCode: true, createdAt: true },
    }),
  ]);
  return { provisioned: provision !== null, subscriptions, assignments };
}

function wonLostPatch(from: DealStage | null, to: DealStage) {
  if (from === to) return {};
  if (to === "WON") return { wonAt: new Date() };
  if (to === "LOST") return { lostAt: new Date() };
  return {};
}

export async function syncOrganizationDeal(
  organizationId: string,
  opts: { tenantId?: string; space?: string } = {},
): Promise<SyncResult> {
  const tenantId = opts.tenantId ?? AGENCY_CRM_TENANT_ID;
  const space = opts.space ?? AGENCY_CRM_SPACE;

  const result = await prisma.$transaction(async (tx) => {
    // Uma sincronização por organização por vez: duplo clique, cron e provisão
    // simultâneos convergem para o mesmo negócio.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-crm-deal:${organizationId}`})::bigint)`;

    const org = await tx.saasOrganization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true },
    });
    if (!org)
      return { kind: "skipped", reason: "organization_not_found" } as const;

    const slug = deriveSaasCrmStage(await loadFacts(tx, organizationId));
    const pipeline = await ensureSaasGestaoPipeline(tx, tenantId, space);
    const target = pipeline.stages.get(slug)!;

    const deal = await tx.deal.findFirst({
      where: { tenantId, space, saasOrganizationId: organizationId },
      select: { id: true, stageId: true, stage: true },
    });

    if (!deal) {
      const position = await tx.deal.count({
        where: { tenantId, space, stageId: target.id },
      });
      const created = await tx.deal.create({
        data: {
          tenantId,
          space,
          title: `${org.name} — SaaS`,
          source: "saas-signup",
          saasOrganizationId: organizationId,
          pipelineId: pipeline.pipelineId,
          stageId: target.id,
          stage: target.category,
          position,
          ...wonLostPatch(null, target.category),
        },
        select: { id: true },
      });
      return {
        kind: "synced",
        dealId: created.id,
        stage: slug,
        created: true,
        changed: true,
        from: null as string | null,
      } as const;
    }

    if (deal.stageId === target.id) {
      return {
        kind: "synced",
        dealId: deal.id,
        stage: slug,
        created: false,
        changed: false,
        from: deal.stageId,
      } as const;
    }

    const position = await tx.deal.count({
      where: { tenantId, space, stageId: target.id },
    });
    await tx.deal.update({
      where: { id: deal.id },
      data: {
        pipelineId: pipeline.pipelineId,
        stageId: target.id,
        stage: target.category,
        position,
        ...wonLostPatch(deal.stage, target.category),
      },
    });
    return {
      kind: "synced",
      dealId: deal.id,
      stage: slug,
      created: false,
      changed: true,
      from: deal.stageId,
    } as const;
  });

  if (result.kind === "skipped") return result;

  if (result.changed) {
    // Trilha do negócio (aba Histórico). Nunca lança.
    await logCommercialEvent({
      tenantId,
      space,
      type: result.created ? "deal.created" : "deal.stage_changed",
      message: result.created
        ? "Organização SaaS acompanhada no CRM SaaS Gestão"
        : `Etapa SaaS atualizada para ${result.stage}`,
      dealId: result.dealId,
      metadata: { source: "saas-crm-sync", stage: result.stage },
    });
  }
  return {
    kind: "synced",
    dealId: result.dealId,
    stage: result.stage,
    created: result.created,
    changed: result.changed,
  };
}

/** Igual a `syncOrganizationDeal`, mas NUNCA lança: falha vai para a trilha. */
export async function syncOrganizationDealSafe(
  organizationId: string,
  opts: { tenantId?: string; space?: string } = {},
): Promise<SyncResult | { kind: "failed" }> {
  try {
    return await syncOrganizationDeal(organizationId, opts);
  } catch (err) {
    await logCommercialEvent({
      tenantId: opts.tenantId ?? AGENCY_CRM_TENANT_ID,
      space: opts.space ?? AGENCY_CRM_SPACE,
      type: "saas.crm_sync_failed",
      message: "Falha ao sincronizar a organização SaaS com o CRM",
      // Só o id e a classe do erro: nada de dado pessoal nem payload.
      metadata: {
        organizationId,
        error: err instanceof Error ? err.name : "unknown",
      },
    });
    return { kind: "failed" };
  }
}

export interface SyncAllResult {
  total: number;
  created: number;
  changed: number;
  failed: number;
}

/**
 * Passa por todas as organizações, em lotes por id. É o backfill (organizações
 * criadas antes da 018.2) E o que garante a convergência das transições que
 * acontecem fora de um gancho (varreduras de cobrança, expirações). Idempotente.
 */
export async function syncAllOrganizationDeals(
  opts: {
    batchSize?: number;
    tenantId?: string;
    space?: string;
    /** Backfill dirigido: só estas organizações. Ausente = todas. */
    organizationIds?: readonly string[];
  } = {},
): Promise<SyncAllResult> {
  const batchSize = opts.batchSize ?? 100;
  const out: SyncAllResult = { total: 0, created: 0, changed: 0, failed: 0 };
  let cursor: string | undefined;
  for (;;) {
    const orgs = await prisma.saasOrganization.findMany({
      ...(opts.organizationIds
        ? { where: { id: { in: [...opts.organizationIds] } } }
        : {}),
      orderBy: { id: "asc" },
      take: batchSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      select: { id: true },
    });
    if (orgs.length === 0) break;
    for (const { id } of orgs) {
      out.total += 1;
      const r = await syncOrganizationDealSafe(id, opts);
      if (r.kind === "failed") out.failed += 1;
      else if (r.kind === "synced") {
        if (r.created) out.created += 1;
        if (r.changed) out.changed += 1;
      }
    }
    cursor = orgs[orgs.length - 1]!.id;
  }
  return out;
}
