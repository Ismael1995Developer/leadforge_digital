/**
 * Quais providers governam UM cliente (PR 5A.4) — só leituras.
 *
 * Um provider é GOVERNADO para o cliente quando ao menos uma destas vale:
 *  1. é "querido": há entitlement ativo de um add-on dele, OU o negócio do
 *     ciclo congelou um add-on dele em `Deal.metadata.purchase.addons`
 *     (cobre o teste grátis, que ainda não gera entitlement);
 *  2. já existe `ClientIntegration` viva com id externo para ele;
 *  3. já existe `ProviderOperation` (histórica ou pendente) para ele.
 *
 * "Querido" é a ÚNICA coisa que autoriza criar conta nova (PROVISION); as
 * demais transições são governadas pelo ciclo de vida. A lista é filtrada
 * pelo registry, pela trava e por `legacyQueue` (Bolten fica de fora).
 */

import { IntegrationPlatform } from "@prisma/client";
import type { Prisma, PrismaClient } from "@prisma/client";
import { SIGNED_CONTRACT_OR_SITE_PACKAGE } from "@/lib/external-addons/entitlement-origin";
import { parseExternalAddonSnapshots } from "@/lib/external-addons/entitlements";
import { enabledProviderPlatforms } from "./flag";
import { currentProviderRegistry, normalizeProviderKey } from "./registry";
import type { ProviderRegistry } from "./registry";
import type { ProviderDefinition } from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

const PLATFORMS = new Set<string>(Object.values(IntegrationPlatform));

export function asIntegrationPlatform(key: string): IntegrationPlatform | null {
  return PLATFORMS.has(key) ? (key as IntegrationPlatform) : null;
}

/**
 * Providers que o framework pode governar agora: registrados, com fila
 * própria do framework, ligados na trava e com plataforma válida no schema.
 * Trava vazia → lista vazia (zero escrita).
 */
export function activeProviderDefinitions(
  options: {
    registry?: ProviderRegistry;
    enabled?: ReadonlySet<string>;
  } = {},
): ProviderDefinition[] {
  const enabled = options.enabled ?? enabledProviderPlatforms();
  if (enabled.size === 0) return [];
  return (options.registry ?? currentProviderRegistry())
    .list()
    .filter(
      (def) =>
        !def.legacyQueue &&
        enabled.has(def.key) &&
        asIntegrationPlatform(def.key) !== null,
    );
}

/** Providers REGISTRADOS governáveis pelo framework, ligados ou não (prévia). */
export function framedProviderDefinitions(
  registry: ProviderRegistry = currentProviderRegistry(),
): ProviderDefinition[] {
  return registry
    .list()
    .filter((def) => !def.legacyQueue && asIntegrationPlatform(def.key));
}

export interface ClientScope {
  tenantId: string;
  space: string;
  clientId: string;
}

/**
 * Chaves de provider (normalizadas) "queridas" pelo cliente: entitlement
 * ativo OU add-on congelado na compra do negócio do ciclo.
 */
export async function loadWantedProviderKeys(
  db: Db,
  scope: ClientScope,
  dealId: string | null,
): Promise<Set<string>> {
  const wanted = new Set<string>();

  const entitlements = await db.clientFeatureEntitlement.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      active: true,
      client: {
        tenantId: scope.tenantId,
        space: scope.space,
        deletedAt: null,
      },
      AND: [SIGNED_CONTRACT_OR_SITE_PACKAGE],
    },
    select: { externalAddon: { select: { provider: true } } },
  });
  for (const row of entitlements) {
    wanted.add(normalizeProviderKey(row.externalAddon.provider));
  }

  if (dealId) {
    const deal = await db.deal.findFirst({
      where: {
        id: dealId,
        tenantId: scope.tenantId,
        space: scope.space,
        clientId: scope.clientId,
        deletedAt: null,
      },
      select: { metadata: true },
    });
    const metadata =
      deal?.metadata &&
      typeof deal.metadata === "object" &&
      !Array.isArray(deal.metadata)
        ? (deal.metadata as Record<string, unknown>)
        : null;
    const purchase = metadata?.purchase;
    const addons =
      purchase && typeof purchase === "object"
        ? parseExternalAddonSnapshots(
            (purchase as Record<string, unknown>).addons,
          )
        : [];
    if (addons.length > 0) {
      // O snapshot guarda o id; o provider vem SEMPRE do catálogo do
      // tenant+espaço (nunca de texto do snapshot).
      const rows = await db.externalAddon.findMany({
        where: {
          id: { in: [...new Set(addons.map((a) => a.externalAddonId))] },
          tenantId: scope.tenantId,
          space: scope.space,
        },
        select: { provider: true },
      });
      for (const row of rows) wanted.add(normalizeProviderKey(row.provider));
    }
  }
  return wanted;
}

/** Plataformas em que o cliente já tem vínculo vivo ou histórico de operação. */
export async function loadBoundOrHistoricPlatforms(
  db: Db,
  scope: ClientScope,
  platforms: readonly IntegrationPlatform[],
): Promise<Set<string>> {
  if (platforms.length === 0) return new Set();
  const [bindings, history] = await Promise.all([
    db.clientIntegration.findMany({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        clientId: scope.clientId,
        platform: { in: [...platforms] },
        deletedAt: null,
        externalId: { not: null },
      },
      select: { platform: true },
    }),
    db.providerOperation.findMany({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        clientId: scope.clientId,
        platform: { in: [...platforms] },
      },
      select: { platform: true },
      distinct: ["platform"],
    }),
  ]);
  return new Set([
    ...bindings.map((row) => row.platform as string),
    ...history.map((row) => row.platform as string),
  ]);
}

/** Subconjunto de `defs` governado para o cliente (querido, vinculado ou com histórico). */
export async function governedDefinitions(
  db: Db,
  scope: ClientScope,
  dealId: string | null,
  defs: readonly ProviderDefinition[],
): Promise<{ def: ProviderDefinition; wanted: boolean }[]> {
  if (defs.length === 0) return [];
  const wantedKeys = await loadWantedProviderKeys(db, scope, dealId);
  const platforms = defs
    .map((def) => asIntegrationPlatform(def.key))
    .filter((p): p is IntegrationPlatform => p !== null);
  const known = await loadBoundOrHistoricPlatforms(db, scope, platforms);
  return defs
    .filter((def) => wantedKeys.has(def.key) || known.has(def.key))
    .map((def) => ({ def, wanted: wantedKeys.has(def.key) }));
}
