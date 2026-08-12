/**
 * LeadForge Clientes — Fase 10: serviços efetivamente ativos pra um cliente
 * (§17-19). Gerado pela ativação automática ao assinar o contrato (ver
 * lib/contratos/ativacao) — distinto do catálogo (Service) e da venda
 * congelada (Proposal/Contract). Escopado pelo espaço ativo; soft delete.
 */

import { prisma } from "@/lib/prisma";
import { NotFoundError } from "@/lib/api";
import type {
  ContractedService,
  ContractedServiceStatus,
  SitePackageBillingPeriod,
} from "@prisma/client";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type { SpaceId } from "@/lib/spaces/config";

const TENANT_ID = "leadforge";

export interface ContractedServiceDTO
  extends Omit<
    ContractedService,
    "startDate" | "createdAt" | "updatedAt" | "deletedAt" | "price"
  > {
  startDate: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  price: number | null;
}

function toDTO(c: ContractedService): ContractedServiceDTO {
  return {
    ...c,
    price: c.price === null ? null : Number(c.price),
    startDate: c.startDate.toISOString(),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
  };
}

export async function listContractedServices(
  clientId: string,
): Promise<ContractedServiceDTO[]> {
  const rows = await prisma.contractedService.findMany({
    where: { clientId, deletedAt: null },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(toDTO);
}

/** Serviços gerados por UMA ativação (um contrato) — pra exibir no ContractDetail. */
export async function listContractedServicesByContract(
  contractId: string,
): Promise<ContractedServiceDTO[]> {
  const rows = await prisma.contractedService.findMany({
    where: { contractId, deletedAt: null },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(toDTO);
}

/**
 * Idempotente por (contractId, serviceId), (proposalId, serviceId) ou
 * `paymentReference` (checkout público — ver [[lib/sitePackages/checkout]]):
 * se a ativação já gerou este serviço contratado pra esta origem, retorna o
 * existente em vez de duplicar (protege contra reprocessamento do
 * orquestrador de ativação — contrato assinado, cobrança avulsa paga OU
 * webhook do Mercado Pago reenviado).
 */
export async function createContractedService(
  input: {
    clientId: string;
    contractId?: string | null;
    proposalId?: string | null;
    sitePackageId?: string | null;
    serviceId: string;
    serviceName: string;
    price?: number | null;
    pricePeriod?: SitePackageBillingPeriod | null;
    paymentReference?: string | null;
    origin?: string | null;
  },
  spaceOverride?: SpaceId,
): Promise<ContractedServiceDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());

  if (input.paymentReference) {
    const existing = await prisma.contractedService.findFirst({
      where: { paymentReference: input.paymentReference, deletedAt: null },
    });
    if (existing) return toDTO(existing);
  } else if (input.contractId || input.proposalId) {
    const existing = await prisma.contractedService.findFirst({
      where: {
        ...(input.contractId
          ? { contractId: input.contractId }
          : { proposalId: input.proposalId }),
        serviceId: input.serviceId,
        deletedAt: null,
      },
    });
    if (existing) return toDTO(existing);
  }

  const c = await prisma.contractedService.create({
    data: {
      tenantId: TENANT_ID,
      space,
      clientId: input.clientId,
      contractId: input.contractId ?? null,
      proposalId: input.proposalId ?? null,
      sitePackageId: input.sitePackageId ?? null,
      serviceId: input.serviceId,
      serviceName: input.serviceName,
      price: input.price ?? null,
      pricePeriod: input.pricePeriod ?? null,
      paymentReference: input.paymentReference ?? null,
      origin: input.origin ?? null,
    },
  });
  return toDTO(c);
}

export async function updateContractedServiceStatus(
  id: string,
  status: ContractedServiceStatus,
): Promise<ContractedServiceDTO> {
  const existing = await prisma.contractedService.findFirst({
    where: { id, deletedAt: null },
  });
  if (!existing) throw new NotFoundError("Serviço contratado não encontrado");

  const c = await prisma.contractedService.update({
    where: { id },
    data: { status },
  });
  return toDTO(c);
}
