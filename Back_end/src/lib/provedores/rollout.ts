/**
 * Prévia de implantação do Provider Framework (PR 5A.4) — ESTRITAMENTE
 * SOMENTE LEITURA.
 *
 * Responde, antes de uma plataforma entrar em `PROVIDER_OPERATIONS_ENABLED`:
 * quantos clientes o provider governaria e quais operações a primeira rodada
 * abriria ou cancelaria. O estado de cada cliente vem dos FATOS
 * (`loadLifecycleFacts`), nunca da etapa do CRM, e o plano é o MESMO da sync
 * (`planProviderOperation`). Aqui só há SELECT: nenhuma operação gravada,
 * nenhum lock, nenhum negócio movido, nenhuma chamada ao provider.
 *
 * Nenhum id de conta, e-mail ou segredo sai na resposta.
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
import {
  asIntegrationPlatform,
  framedProviderDefinitions,
  governedDefinitions,
} from "./client-providers";
import { enabledProviderPlatforms } from "./flag";
import {
  currentProviderRegistry,
  deriveProviderMode,
  type ProviderRegistry,
} from "./registry";
import { planProviderOperation } from "./repository";
import {
  PROVIDER_OPERATION_KINDS,
  type ProviderDerivedMode,
  type ProviderExecution,
  type ProviderOperationCancelReason,
  type ProviderOperationKind,
} from "./types";

export interface ProviderRolloutItem {
  clientId: string;
  clientName: string;
  dealId: string | null;
  /** Estado que os FATOS exigem agora — é o que decide. */
  lifecycleState: CustomerLifecycleState | null;
  create: ProviderOperationKind | null;
  execution: ProviderExecution | null;
  cancel: ProviderOperationCancelReason | null;
  /** Havia o que fazer, mas o provider não tem a capability. */
  unsupported: ProviderOperationKind | null;
}

export interface ProviderRolloutProvider {
  platform: string;
  displayName: string;
  mode: ProviderDerivedMode;
  /** A plataforma está na trava `PROVIDER_OPERATIONS_ENABLED`? */
  enabled: boolean;
  governedClients: number;
  wouldCreate: Record<ProviderOperationKind, number>;
  wouldCancel: number;
  wouldBeUnsupported: number;
  pendingNow: number;
  items: ProviderRolloutItem[];
}

export interface ProviderRolloutPreview {
  evaluatedAt: string;
  lifecycleClients: number;
  /** Teto de itens por provider devolvidos (as contagens são completas). */
  itemLimit: number;
  providers: ProviderRolloutProvider[];
}

export const PROVIDER_ROLLOUT_ITEM_LIMIT = 200;

const emptyCounts = (): Record<ProviderOperationKind, number> =>
  Object.fromEntries(PROVIDER_OPERATION_KINDS.map((k) => [k, 0])) as Record<
    ProviderOperationKind,
    number
  >;

export async function previewProviderRollout(
  scope: { tenantId: string; space: string },
  options: {
    now?: Date;
    registry?: ProviderRegistry;
    enabled?: ReadonlySet<string>;
  } = {},
): Promise<ProviderRolloutPreview> {
  const now = options.now ?? new Date();
  const registry = options.registry ?? currentProviderRegistry();
  const enabled = options.enabled ?? enabledProviderPlatforms();
  const defs = framedProviderDefinitions(registry);

  const preview: ProviderRolloutPreview = {
    evaluatedAt: now.toISOString(),
    lifecycleClients: 0,
    itemLimit: PROVIDER_ROLLOUT_ITEM_LIMIT,
    providers: defs.map((def) => ({
      platform: def.key,
      displayName: def.displayName,
      mode: deriveProviderMode(def),
      enabled: enabled.has(def.key),
      governedClients: 0,
      wouldCreate: emptyCounts(),
      wouldCancel: 0,
      wouldBeUnsupported: 0,
      pendingNow: 0,
      items: [],
    })),
  };
  const space = scope.space;
  if (
    scope.tenantId !== LIFECYCLE_TENANT_ID ||
    !isSpaceId(space) ||
    !BILLING_SPACES.includes(space) ||
    defs.length === 0
  ) {
    return preview;
  }
  const pipeline = await resolveLifecyclePipeline(scope.space);
  if (!pipeline) return preview;

  // Feature-045.8: pendências de todos os provedores numa consulta só (antes,
  // uma contagem por provedor).
  const platforms = preview.providers.flatMap((provider) => {
    const platform = asIntegrationPlatform(provider.platform);
    return platform ? [platform] : [];
  });
  if (platforms.length > 0) {
    const pending = await prisma.providerOperation.groupBy({
      by: ["platform"],
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        platform: { in: platforms },
        status: "PENDING",
      },
      _count: { _all: true },
    });
    const pendingByPlatform = new Map(
      pending.map((row) => [String(row.platform), row._count._all]),
    );
    for (const provider of preview.providers) {
      const platform = asIntegrationPlatform(provider.platform);
      if (!platform) continue;
      provider.pendingNow = pendingByPlatform.get(String(platform)) ?? 0;
    }
  }

  const ctx = {
    tenantId: scope.tenantId,
    space,
    now,
    timeZone: await operationTimeZone(),
    pipeline,
  };
  const deals = await lifecycleDealsByClient(scope.space, pipeline);
  preview.lifecycleClients = deals.length;

  const names = new Map<string, string>();
  const byPlatform = new Map(preview.providers.map((p) => [p.platform, p]));
  const cancelledIds = new Map<string, Set<string>>();

  for (const deal of deals) {
    const clientScope = {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: deal.clientId,
    };
    const facts = await loadLifecycleFacts(prisma, ctx, deal.dealId);
    if (!facts) continue;
    const governed = await governedDefinitions(
      prisma,
      clientScope,
      deal.dealId,
      defs,
    );
    for (const { def, wanted } of governed) {
      const platform = asIntegrationPlatform(def.key);
      const provider = byPlatform.get(def.key);
      if (!platform || !provider) continue;
      provider.governedClients += 1;

      const plan = await planProviderOperation(
        prisma,
        { ...clientScope, platform },
        { def, lifecycleState: facts.derived, wanted },
      );
      const { create, cancel, execution, unsupported } = plan.decision;
      if (create) provider.wouldCreate[create] += 1;
      if (unsupported) provider.wouldBeUnsupported += 1;
      const seen = cancelledIds.get(def.key) ?? new Set<string>();
      cancelledIds.set(def.key, seen);
      if (cancel && plan.pending) seen.add(plan.pending.id);
      for (const stale of plan.foreign) seen.add(stale.id);
      provider.wouldCancel = seen.size;

      if (
        (create || cancel || unsupported) &&
        provider.items.length < PROVIDER_ROLLOUT_ITEM_LIMIT
      ) {
        provider.items.push({
          clientId: deal.clientId,
          clientName: "",
          dealId: deal.dealId,
          lifecycleState: facts.derived,
          create,
          execution,
          cancel,
          unsupported,
        });
        names.set(deal.clientId, "");
      }
    }
  }

  if (names.size > 0) {
    const clients = await prisma.client.findMany({
      where: {
        id: { in: [...names.keys()] },
        tenantId: scope.tenantId,
        space: scope.space,
      },
      select: { id: true, companyName: true },
    });
    const nameOf = new Map(clients.map((c) => [c.id, c.companyName]));
    for (const provider of preview.providers) {
      for (const item of provider.items) {
        item.clientName = nameOf.get(item.clientId) ?? "Cliente";
      }
      provider.items.sort((a, b) =>
        a.clientName.localeCompare(b.clientName, "pt-BR"),
      );
    }
  }
  return preview;
}
