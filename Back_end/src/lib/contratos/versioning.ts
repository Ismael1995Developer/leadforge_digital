/**
 * LeadForge Contratos — Fase 8: versionamento do texto do contrato (§15).
 * Mesmo princípio de recordPriceVersion (Precifica Fase 4): só grava uma
 * nova versão quando o `content` de fato muda — evita bump espúrio em saves
 * que não alteram o texto (ex.: mudar só o status pelo dropdown do painel).
 * Server-only (usa prisma).
 */

import { prisma } from "@backend/lib/prisma";
import type { ContractStatus, Prisma } from "@prisma/client";
import type { ContractVersionDTO, ContractVersionSnapshot } from "./types";

const TENANT_ID = "leadforge";

/**
 * Grava uma nova ContractVersion SE o `content` mudou desde a última
 * versão registrada. Assume que `Contract.content`/`version` JÁ foram
 * persistidos por quem chama — esta função só cuida do histórico. Retorna
 * a nova versão gravada, ou `null` se nada mudou.
 */
export async function recordContractVersion(
  contractId: string,
  content: string,
  totalValue: number,
  status: ContractStatus,
  userId?: string,
): Promise<number | null> {
  const last = await prisma.contractVersion.findFirst({
    where: { contractId },
    orderBy: { version: "desc" },
  });
  const lastSnapshot = last?.snapshot as ContractVersionSnapshot | undefined;
  if (lastSnapshot && lastSnapshot.content === content) return null;

  const nextVersion = (last?.version ?? 0) + 1;
  await prisma.$transaction([
    prisma.contract.update({
      where: { id: contractId },
      data: { version: nextVersion },
    }),
    prisma.contractVersion.create({
      data: {
        tenantId: TENANT_ID,
        contractId,
        version: nextVersion,
        snapshot: {
          content,
          totalValue,
          status,
        } as unknown as Prisma.InputJsonValue,
        createdById: userId ?? null,
      },
    }),
  ]);
  return nextVersion;
}

/** Histórico de versões de UM contrato (mais recente primeiro). */
export async function listContractVersions(
  contractId: string,
): Promise<ContractVersionDTO[]> {
  const rows = await prisma.contractVersion.findMany({
    where: { contractId, tenantId: TENANT_ID },
    orderBy: { version: "desc" },
  });
  return rows.map((v) => ({
    id: v.id,
    contractId: v.contractId,
    version: v.version,
    snapshot: v.snapshot as unknown as ContractVersionSnapshot,
    createdAt: v.createdAt.toISOString(),
  }));
}
