/**
 * Vigência do custo dos recursos externos (Feature-068.2, E1) — leitura e
 * gravação.
 *
 * Quem grava: só a criação e a edição do recurso (`repository.ts`) e o
 * catálogo automático do Bolten, na MESMA transação/escrita do recurso. A
 * vigência é append-only: mudar o custo fecha a aberta e abre outra. O banco
 * garante o resto (migration 20261231100000): FK composta com tenant e espaço,
 * 1 aberta por recurso, sem sobreposição e vigência fechada imutável.
 *
 * Os motores existentes (Bolten, Postiz) continuam lendo
 * `ExternalAddon.costAmount`; nada aqui muda um centavo deles.
 */

import type {
  ExternalAddon,
  ExternalAddonCostVersion,
  ExternalAddonCostVersionSource,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  costFieldsDiffer,
  nextEffectiveFrom,
  type CostFields,
} from "./cost-versions";

type Db = PrismaClient | Prisma.TransactionClient;

export interface CostVersionScope {
  tenantId: string;
  space: string;
}

/** Mesma chave do trigger `external_addon_cost_version_guard`. */
export function costVersionLockKey(externalAddonId: string): string {
  return `external-addon-cost-version:${externalAddonId}`;
}

/** Serializa as mudanças de custo de UM recurso até o fim da transação. */
export async function lockCostVersions(
  tx: Prisma.TransactionClient,
  externalAddonId: string,
): Promise<void> {
  const key = costVersionLockKey(externalAddonId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

type CostColumns = Pick<
  ExternalAddon,
  | "costAmount"
  | "costCurrency"
  | "exchangeRateToBRL"
  | "costBillingMode"
  | "capacityUnits"
>;

export function costFieldsOf(row: CostColumns): CostFields {
  return {
    costAmount: Number(row.costAmount),
    costCurrency: row.costCurrency,
    exchangeRateToBRL: Number(row.exchangeRateToBRL),
    costBillingMode: row.costBillingMode,
    capacityUnits: row.capacityUnits ?? null,
  };
}

export type CostVersionSyncResult =
  | { kind: "unchanged" }
  | {
      kind: "opened";
      versionId: string;
      closedVersionId: string | null;
      effectiveFrom: Date;
    };

/**
 * Depois de gravar o recurso: se o custo dele difere da vigência aberta, fecha
 * a aberta e abre outra a partir de agora. Sem vigência aberta (recurso de
 * antes da 068.2 criado fora do fluxo), abre uma a partir de agora — nunca
 * para trás. Compara com a VIGÊNCIA, não com o recurso antes da edição: assim
 * duas edições concorrentes terminam com a vigência igual ao recurso final.
 */
export async function syncCostVersionTx(
  tx: Prisma.TransactionClient,
  addon: Pick<ExternalAddon, "id" | "tenantId" | "space"> & CostColumns,
  actorId: string | null,
  now: () => Date = () => new Date(),
): Promise<CostVersionSyncResult> {
  await lockCostVersions(tx, addon.id);
  const open = await tx.externalAddonCostVersion.findFirst({
    where: {
      tenantId: addon.tenantId,
      space: addon.space,
      externalAddonId: addon.id,
      effectiveTo: null,
    },
  });
  const fields = costFieldsOf(addon);
  if (open && !costFieldsDiffer(costFieldsOf(open), fields)) {
    return { kind: "unchanged" };
  }
  const effectiveFrom = nextEffectiveFrom(now(), open);
  if (open) {
    await tx.externalAddonCostVersion.update({
      where: { id: open.id },
      data: { effectiveTo: effectiveFrom },
    });
  }
  const created = await tx.externalAddonCostVersion.create({
    data: {
      ...fields,
      tenantId: addon.tenantId,
      space: addon.space,
      externalAddonId: addon.id,
      effectiveFrom,
      source: "EDIT",
      createdById: actorId,
    },
  });
  return {
    kind: "opened",
    versionId: created.id,
    closedVersionId: open?.id ?? null,
    effectiveFrom,
  };
}

export interface CostVersionDTO extends CostFields {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  source: ExternalAddonCostVersionSource;
  createdById: string | null;
}

function toDTO(row: ExternalAddonCostVersion): CostVersionDTO {
  return {
    id: row.id,
    ...costFieldsOf(row),
    effectiveFrom: row.effectiveFrom.toISOString(),
    effectiveTo: row.effectiveTo?.toISOString() ?? null,
    source: row.source,
    createdById: row.createdById,
  };
}

/** Histórico do custo de um recurso, do mais antigo ao atual. */
export async function listCostVersions(
  scope: CostVersionScope,
  externalAddonId: string,
  db: Db = prisma,
): Promise<CostVersionDTO[]> {
  const rows = await db.externalAddonCostVersion.findMany({
    where: { ...scope, externalAddonId },
    orderBy: { effectiveFrom: "asc" },
  });
  return rows.map(toDTO);
}

/** Custo vigente em `at`; `null` = desconhecido (antes da 1ª vigência). */
export async function getCostVersionAt(
  scope: CostVersionScope,
  externalAddonId: string,
  at: Date,
  db: Db = prisma,
): Promise<CostVersionDTO | null> {
  const row = await db.externalAddonCostVersion.findFirst({
    where: {
      ...scope,
      externalAddonId,
      effectiveFrom: { lte: at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
    },
  });
  return row ? toDTO(row) : null;
}
