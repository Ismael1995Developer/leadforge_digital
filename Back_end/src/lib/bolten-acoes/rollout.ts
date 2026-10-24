/**
 * Prévia de implantação das ações Bolten (PR 4B.1) — ESTRITAMENTE SOMENTE
 * LEITURA.
 *
 * Responde, antes de a trava (`BOLTEN_PROJECT_ACTIONS_ENABLED`) ser ligada:
 * quantos clientes vinculados estão suspensos ou cancelados, quantos pedidos
 * de desativação a primeira rodada do ciclo criaria e quais clientes/projetos
 * seriam afetados. Assim o operador não é surpreendido por dezenas de ações.
 *
 * O estado de cada cliente vem dos FATOS — teste, faturas, contratos e
 * cadastro —, pela mesma função que o reconcile usa (`loadLifecycleFacts`).
 * A etapa do negócio no CRM é só projeção do que a última rodada aplicou e
 * NÃO decide nada aqui: um negócio ainda em "Suspenso" cujo cliente já pagou
 * não gera pedido de desativação, e um negócio ainda em "Ativo" cuja fatura
 * já venceu além do prazo gera.
 *
 * O plano (cancelar/abrir) é o mesmo da sync (`planBoltenAction`). Aqui só há
 * SELECT: nenhum negócio é movido, nenhuma fatura criada, nenhum e-mail
 * enfileirado, nenhum bloqueio alterado, nenhuma ação gravada, nenhum lock
 * tomado e nenhuma chamada à Bolten.
 */

import { prisma } from "@backend/lib/prisma";
import { BILLING_SPACES } from "@backend/lib/cobranca/repository";
import {
  LIFECYCLE_TENANT_ID,
  lifecycleDealsByClient,
  loadLifecycleFacts,
  operationTimeZone,
  resolveLifecyclePipeline,
} from "@backend/lib/ciclo-vida/repository";
import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";
import { isSpaceId } from "@backend/lib/spaces/config";
import { boltenProjectActionsEnabled } from "./flag";
import { planBoltenAction } from "./repository";
import {
  desiredExternalState,
  type BoltenActionCancelReason,
  type BoltenProjectActionKind,
} from "./status";

export interface BoltenRolloutItem {
  clientId: string;
  clientName: string;
  dealId: string;
  externalProjectId: string | null;
  projectName: string | null;
  /** Estado que os FATOS exigem agora — é o que decide. */
  lifecycleState: CustomerLifecycleState | null;
  /** Estado que a etapa do negócio mostra (projeção; pode estar atrasada). */
  stageState: CustomerLifecycleState | null;
  /** Ação que seria ABERTA para este cliente. */
  create: BoltenProjectActionKind | null;
  /** Pendência atual deste cliente que seria cancelada, e por quê. */
  cancel: BoltenActionCancelReason | null;
}

export interface BoltenRolloutPreview {
  /** A criação automática já está ligada neste ambiente? */
  enabled: boolean;
  /** Instante usado para calcular o estado de cada cliente. */
  evaluatedAt: string;
  /** Clientes com negócio no ciclo de vida, neste espaço. */
  lifecycleClients: number;
  /** Deles, com projeto Bolten vinculado. */
  linkedClients: number;
  /** Vinculados cujos fatos os põem em SUSPENSO ou CANCELADO. */
  linkedOff: number;
  wouldCreate: Record<BoltenProjectActionKind, number>;
  /** Ações pendentes que seriam canceladas (cada uma contada uma vez). */
  wouldCancel: number;
  /** Ações PENDING que já existem agora. */
  pendingNow: number;
  /** Só quem teria alguma ação aberta ou cancelada. */
  items: BoltenRolloutItem[];
}

function emptyPreview(now: Date): BoltenRolloutPreview {
  return {
    enabled: boltenProjectActionsEnabled(),
    evaluatedAt: now.toISOString(),
    lifecycleClients: 0,
    linkedClients: 0,
    linkedOff: 0,
    wouldCreate: { DEACTIVATE_PROJECT: 0, REACTIVATE_PROJECT: 0 },
    wouldCancel: 0,
    pendingNow: 0,
    items: [],
  };
}

type Change = Omit<BoltenRolloutItem, "clientName" | "projectName">;

export async function previewBoltenActionRollout(
  scope: { tenantId: string; space: string },
  options: { now?: Date } = {},
): Promise<BoltenRolloutPreview> {
  const now = options.now ?? new Date();
  const preview = emptyPreview(now);
  // O ciclo de vida só roda neste tenant e nos espaços com cobrança
  // sincronizada: fora disso não há estado desejado, logo nenhuma ação.
  if (scope.tenantId !== LIFECYCLE_TENANT_ID) return preview;
  if (!isSpaceId(scope.space) || !BILLING_SPACES.includes(scope.space)) {
    return preview;
  }
  const pipeline = await resolveLifecyclePipeline(scope.space);
  if (!pipeline) return preview;

  preview.pendingNow = await prisma.boltenProjectAction.count({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      status: "PENDING",
    },
  });

  const ctx = {
    tenantId: scope.tenantId,
    space: scope.space,
    now,
    timeZone: await operationTimeZone(),
    pipeline,
  };
  const deals = await lifecycleDealsByClient(scope.space, pipeline);
  preview.lifecycleClients = deals.length;

  const changes = new Map<string, Change>();
  const cancelledActionIds = new Set<string>();
  for (const deal of deals) {
    // Os mesmos fatos e a mesma regra do reconcile — nunca a etapa do CRM.
    const facts = await loadLifecycleFacts(prisma, ctx, deal.dealId);
    // Sem fatos, o reconcile também sairia sem tocar na fila.
    if (!facts) continue;

    const plan = await planBoltenAction(
      prisma,
      {
        tenantId: scope.tenantId,
        space: scope.space,
        clientId: deal.clientId,
      },
      facts.derived,
    );
    if (plan.link) {
      preview.linkedClients += 1;
      if (desiredExternalState(facts.derived) === "OFF") preview.linkedOff += 1;
    }

    const { create, cancel } = plan.decision;
    if (create) preview.wouldCreate[create] += 1;
    if (cancel && plan.pending) cancelledActionIds.add(plan.pending.id);
    if (create || cancel) {
      changes.set(deal.clientId, {
        clientId: deal.clientId,
        dealId: deal.dealId,
        externalProjectId: plan.link?.externalProjectId ?? null,
        lifecycleState: facts.derived,
        stageState: facts.applied,
        create,
        cancel,
      });
    }

    // Pendência que OUTRO cliente deixou para o projeto que hoje é deste.
    for (const stale of plan.foreign) {
      cancelledActionIds.add(stale.id);
      if (changes.has(stale.clientId)) continue;
      changes.set(stale.clientId, {
        clientId: stale.clientId,
        dealId: stale.dealId,
        externalProjectId: stale.externalProjectId,
        lifecycleState: null,
        stageState: null,
        create: null,
        cancel: stale.reason,
      });
    }
  }
  preview.wouldCancel = cancelledActionIds.size;
  if (changes.size === 0) return preview;

  const clientIds = [...changes.keys()];
  const [clients, integrations] = await Promise.all([
    prisma.client.findMany({
      where: {
        id: { in: clientIds },
        tenantId: scope.tenantId,
        space: scope.space,
      },
      select: { id: true, companyName: true },
    }),
    prisma.clientIntegration.findMany({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        clientId: { in: clientIds },
        platform: "BOLTEN",
        deletedAt: null,
      },
      select: { clientId: true, externalName: true },
    }),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.companyName]));
  const projectName = new Map(
    integrations.map((i) => [i.clientId, i.externalName]),
  );

  preview.items = [...changes.values()]
    .map((change) => ({
      ...change,
      clientName: clientName.get(change.clientId) ?? "Cliente",
      projectName: projectName.get(change.clientId) ?? null,
    }))
    .sort((a, b) => a.clientName.localeCompare(b.clientName, "pt-BR"));
  return preview;
}
