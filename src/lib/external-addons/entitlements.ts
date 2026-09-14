import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type {
  ProposalAddonSnapshot,
  ProposalItem,
} from "@/lib/propostas/types";

const TENANT_ID = "leadforge";

const snapshotSchema = z.object({
  externalAddonId: z.string().min(1),
  commercialName: z.string().min(1),
  featureKey: z.string().min(1),
  sourceType: z.enum(["SERVICE", "COMBO", "DIRECT"]),
  sourceId: z.string().min(1),
  saleMode: z.enum(["INCLUDED", "OPTIONAL"]),
  quantity: z.number().positive(),
  saleBillingPeriod: z.enum(["MONTHLY", "YEARLY", "ONE_TIME"]),
});

export function extractExternalAddonSnapshots(
  items: readonly ProposalItem[],
): ProposalAddonSnapshot[] {
  const snapshots = new Map<string, ProposalAddonSnapshot>();
  const addSnapshot = (snapshot: ProposalAddonSnapshot) => {
    const key = [
      snapshot.featureKey,
      snapshot.sourceType,
      snapshot.sourceId,
    ].join(":");
    const current = snapshots.get(key);
    snapshots.set(
      key,
      current
        ? { ...current, quantity: current.quantity + snapshot.quantity }
        : snapshot,
    );
  };
  for (const item of items) {
    const itemQuantity = item.quantity && item.quantity > 0 ? item.quantity : 1;
    for (const included of item.includedAddons ?? []) {
      addSnapshot({
        ...included,
        quantity: included.quantity * itemQuantity,
      });
    }
    if (
      item.kind === "addon" &&
      item.externalAddonId &&
      item.featureKey &&
      item.sourceType &&
      item.sourceId &&
      item.saleBillingPeriod
    ) {
      addSnapshot({
        externalAddonId: item.externalAddonId,
        commercialName: item.name,
        featureKey: item.featureKey,
        sourceType: item.sourceType,
        sourceId: item.sourceId,
        saleMode: "OPTIONAL",
        quantity: itemQuantity,
        saleBillingPeriod: item.saleBillingPeriod,
      });
    }
  }
  return [...snapshots.values()];
}

export function parseExternalAddonSnapshots(
  value: unknown,
): ProposalAddonSnapshot[] {
  const parsed = z.array(snapshotSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** Idempotente: reprocessar uma assinatura reativa a mesma origem histórica. */
export async function syncContractFeatureEntitlements(
  contractId: string,
  spaceOverride?: string,
): Promise<number> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const contract = await prisma.contract.findFirst({
    where: {
      id: contractId,
      tenantId: TENANT_ID,
      space,
      status: "SIGNED",
      deletedAt: null,
    },
    select: {
      id: true,
      clientId: true,
      proposalId: true,
      startDate: true,
      externalAddonsSnapshot: true,
    },
  });
  if (!contract) return 0;

  const snapshots = parseExternalAddonSnapshots(
    contract.externalAddonsSnapshot,
  );
  if (snapshots.length === 0) return 0;

  await prisma.$transaction(
    snapshots.map((snapshot) =>
      prisma.clientFeatureEntitlement.upsert({
        where: {
          tenantId_space_clientId_featureKey_contractId_sourceType_sourceId: {
            tenantId: TENANT_ID,
            space,
            clientId: contract.clientId,
            featureKey: snapshot.featureKey,
            contractId: contract.id,
            sourceType: snapshot.sourceType,
            sourceId: snapshot.sourceId,
          },
        },
        create: {
          tenantId: TENANT_ID,
          space,
          clientId: contract.clientId,
          externalAddonId: snapshot.externalAddonId,
          featureKey: snapshot.featureKey,
          sourceType: snapshot.sourceType,
          sourceId: snapshot.sourceId,
          contractId: contract.id,
          proposalId: contract.proposalId,
          quantity: snapshot.quantity,
          active: true,
          startedAt: contract.startDate,
        },
        update: {
          externalAddonId: snapshot.externalAddonId,
          proposalId: contract.proposalId,
          quantity: snapshot.quantity,
          active: true,
          endedAt: null,
        },
      }),
    ),
  );
  return snapshots.length;
}

export async function hasActiveFeatureEntitlement(
  clientId: string,
  featureKey: string,
  spaceOverride?: string,
): Promise<boolean> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const entitlement = await prisma.clientFeatureEntitlement.findFirst({
    where: {
      tenantId: TENANT_ID,
      space,
      clientId,
      featureKey,
      active: true,
      client: { tenantId: TENANT_ID, space, deletedAt: null },
      contract: { status: "SIGNED", deletedAt: null },
    },
    select: { id: true },
  });
  return Boolean(entitlement);
}
