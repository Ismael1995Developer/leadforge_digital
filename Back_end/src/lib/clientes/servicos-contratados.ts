/**
 * LeadForge Clientes — Fase 10: serviços efetivamente ativos pra um cliente
 * (§17-19). Gerado pela ativação automática ao assinar o contrato (ver
 * lib/contratos/ativacao) — distinto do catálogo (Service) e da venda
 * congelada (Proposal/Contract). Escopado pelo espaço ativo; soft delete.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { NotFoundError } from "@backend/lib/api";
import type {
  ContractedService,
  ContractedServiceStatus,
  SitePackageBillingPeriod,
} from "@prisma/client";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import type { SpaceId } from "@backend/lib/spaces/config";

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

  // Mesma chave dos índices únicos parciais (migration FIX.12): referência de
  // pagamento; contrato + serviço; proposta + serviço (sem contrato).
  const findExisting = async () => {
    if (input.paymentReference) {
      return prisma.contractedService.findFirst({
        where: {
          tenantId: TENANT_ID,
          paymentReference: input.paymentReference,
          deletedAt: null,
        },
      });
    }
    if (input.contractId || input.proposalId) {
      return prisma.contractedService.findFirst({
        where: {
          tenantId: TENANT_ID,
          space,
          ...(input.contractId
            ? { contractId: input.contractId }
            : { contractId: null, proposalId: input.proposalId }),
          serviceId: input.serviceId,
          deletedAt: null,
        },
      });
    }
    return null;
  };

  const existing = await findExisting();
  if (existing) return toDTO(existing);

  try {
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
  } catch (err) {
    // Corrida (webhook × webhook, webhook × polling): a outra chamada gravou
    // primeiro e o índice único recusou esta. Relê e devolve a que existe.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const winner = await findExisting();
      if (winner) return toDTO(winner);
    }
    throw err;
  }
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
