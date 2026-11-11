/**
 * Concessões administrativas do catálogo SaaS — Feature-018.3.
 *
 * Duas operações que o Master faz pelo painel: conceder/encerrar um PACOTE e
 * conceder um COMPLEMENTO (módulo ou cota). São registros simulados — nenhuma
 * cobrança, fatura ou gateway é criado ou chamado.
 *
 * Garantias (o servidor decide, a tela só envia a intenção):
 *  - organização e versão de oferta vêm do BANCO, nunca do corpo; o módulo de
 *    uma concessão é lido do snapshot congelado da versão vinculada;
 *  - uma organização por vez (advisory lock) e transação do SaaS
 *    (`saasTransaction`: sem falso sucesso no COMMIT deferido);
 *  - idempotente: repetir o mesmo pacote não cria linha nova; o complemento
 *    usa a chave de idempotência única do banco;
 *  - recusa conceder pacote simulado a quem já tem assinatura PAGA em vigor
 *    (o estado híbrido faria o cliente pagar um plano e operar outro);
 *  - o autor entra na trilha (`SaasGrantEvent.payload.actorId`).
 */

import type { Prisma } from "@prisma/client";
import { ConflictError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";

import {
  SaasCatalogError,
  parseOfferSnapshot,
  type OfferSnapshot,
} from "./publication";
import { assignSimulatedPackage, grantAddon } from "./repository";
import { AuthorizedOrganizationScope } from "./scope";
import type { CatalogModule, PaidStanding, SaasProductKey } from "./types";

type Tx = Prisma.TransactionClient;

/** O que o painel pode pedir: conceder (`active`) ou encerrar (`ended`). */
export type AdminPackageStanding = Extract<PaidStanding, "active" | "ended">;

/** Estados em que uma assinatura paga REAL ainda vale (ou pode voltar a valer). */
const LIVE_SUBSCRIPTION = [
  "active",
  "past_due",
  "cancel_at_period_end",
  "read_only",
  "suspended",
] as const;

async function lockOrganization(tx: Tx, organizationId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-admin-grant:${organizationId}`})::bigint)`;
  const org = await tx.saasOrganization.findUnique({
    where: { id: organizationId },
    select: { id: true },
  });
  if (!org) {
    throw new SaasCatalogError("NOT_FOUND", "organização inexistente");
  }
  return AuthorizedOrganizationScope.fromLoadedRow(org);
}

export async function adminAssignPackage(input: {
  organizationId: string;
  actorId: string;
  productKey: SaasProductKey;
  packageCode: "plus" | "premium";
  standing: AdminPackageStanding;
  periodEndsAt: Date | null;
}): Promise<{ id: string; created: boolean }> {
  return saasTransaction(prisma, async (tx) => {
    const scope = await lockOrganization(tx, input.organizationId);

    const live = await tx.saasSubscription.findFirst({
      where: {
        organizationId: scope.organizationId,
        status: { in: [...LIVE_SUBSCRIPTION] },
      },
      select: { id: true },
    });
    if (live) {
      throw new ConflictError(
        "A organização tem assinatura paga em vigor. Altere o plano pelo fluxo de assinatura.",
      );
    }

    // Idempotência por estado: o último pacote concedido já é este?
    const last = await tx.saasPackageAssignment.findFirst({
      where: { organizationId: scope.organizationId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        packageCode: true,
        standing: true,
        periodEndsAt: true,
        simulated: true,
      },
    });
    if (
      last &&
      last.simulated &&
      last.packageCode === input.packageCode &&
      last.standing === input.standing &&
      (last.periodEndsAt?.getTime() ?? null) ===
        (input.periodEndsAt?.getTime() ?? null)
    ) {
      return { id: last.id, created: false };
    }

    const assignment = await assignSimulatedPackage(tx, {
      scope,
      productKey: input.productKey,
      packageCode: input.packageCode,
      standing: input.standing,
      periodEndsAt: input.periodEndsAt,
      actorId: input.actorId,
    });
    return { id: assignment.id, created: true };
  });
}

function findSnapshotModule(
  snapshot: OfferSnapshot,
  key: string,
): CatalogModule | null {
  const pools: CatalogModule[][] = [
    snapshot.packages.premium,
    snapshot.packages.plus,
    snapshot.packages.free,
    snapshot.promotion?.modules ?? [],
  ];
  for (const pool of pools) {
    const found = pool.find((m) => m.key === key);
    if (found) return found;
  }
  return null;
}

export async function adminGrantAddon(input: {
  organizationId: string;
  actorId: string;
  productKey: SaasProductKey;
  moduleKey: string;
  stack: "grant" | "add";
  metric: string | null;
  amount: number | null;
  periodEndsAt: Date | null;
  idempotencyKey: string;
}): Promise<{ id: string; created: boolean }> {
  return saasTransaction(prisma, async (tx) => {
    const scope = await lockOrganization(tx, input.organizationId);

    // Repetição da mesma operação: devolve a concessão já gravada.
    const existing = await tx.saasAddonGrant.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { id: true, organizationId: true },
    });
    if (existing) {
      if (existing.organizationId !== scope.organizationId) {
        // A chave é de OUTRA organização: nunca devolve dado alheio.
        throw new ConflictError("Chave de operação já utilizada.");
      }
      return { id: existing.id, created: false };
    }

    // O módulo vem do snapshot congelado da versão vinculada, não do corpo.
    let snapshotModule: CatalogModule | null = null;
    if (input.stack === "grant") {
      const binding = await tx.saasOrganizationProduct.findFirst({
        where: {
          organizationId: scope.organizationId,
          product: { key: input.productKey },
        },
        select: { offerVersion: { select: { snapshot: true } } },
      });
      if (!binding) {
        throw new SaasCatalogError(
          "NOT_FOUND",
          "organização sem este produto concedido",
        );
      }
      snapshotModule = findSnapshotModule(
        parseOfferSnapshot(binding.offerVersion.snapshot),
        input.moduleKey,
      );
      if (!snapshotModule) {
        throw new SaasCatalogError(
          "ADDON_INVALID",
          "módulo inexistente na versão da organização",
        );
      }
    }

    const addon = await grantAddon(tx, {
      scope,
      productKey: input.productKey,
      moduleKey: input.moduleKey,
      stack: input.stack,
      metric: input.metric,
      amount: input.amount,
      standing: "active",
      periodEndsAt: input.periodEndsAt,
      idempotencyKey: input.idempotencyKey,
      module: snapshotModule,
      actorId: input.actorId,
    });
    return { id: addon.id, created: true };
  });
}
