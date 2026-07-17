/**
 * Repositório do módulo Contratos — gerado a partir de uma Proposta aceita.
 * Escopado pelo espaço ativo; soft delete.
 */

import { randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import type { Contract, Prisma } from "@prisma/client";
import { NotFoundError, BadRequestError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { addMonths, monthsForCadence } from "@/lib/shared/recurrence";
import { getProposal } from "@/lib/propostas/repository";
import { getClient } from "@/lib/clientes/repository";
import { assertClientNotBlocked } from "@/lib/clientes/blocking";
import { getCompanyInfo } from "@/lib/empresa/repository";
import { buildContractContent } from "./template";
import { renderTemplate } from "./template-render";
import { getTemplate, ensureDefaultTemplate } from "./template-repository";
import type { ContractDTO, ContractListFilters } from "./types";
import type { ContractCreateInput, ContractUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

type ContractWithClient = Contract & {
  client?: { companyName: string; whatsapp: string | null } | null;
};

function toContractDTO(c: ContractWithClient): ContractDTO {
  return {
    ...c,
    startDate: c.startDate.toISOString(),
    endDate: c.endDate.toISOString(),
    totalValue: Number(c.totalValue),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
    clientName: c.client?.companyName ?? null,
    clientWhatsapp: c.client?.whatsapp ?? null,
  };
}

const includeClient = {
  client: { select: { companyName: true, whatsapp: true } },
} satisfies Prisma.ContractInclude;

export async function listContracts(
  filters: ContractListFilters = {},
): Promise<ContractDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.ContractWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.status) where.status = filters.status;
  if (filters.q) {
    where.title = { contains: filters.q.trim(), mode: "insensitive" };
  }
  const rows = await prisma.contract.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: includeClient,
  });
  return rows.map(toContractDTO);
}

export async function getContract(id: string): Promise<ContractDTO | null> {
  const space = await getActiveSpaceId();
  const c = await prisma.contract.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeClient,
  });
  return c ? toContractDTO(c) : null;
}

/**
 * Gera o contrato a partir de uma Proposta ACEITA: busca a proposta + o
 * cliente vinculado, exige CPF/CNPJ já preenchido no cliente (a UI deve
 * garantir isso antes de chamar), monta o texto via `buildContractContent`
 * e grava `title`/`totalValue` como snapshot da proposta.
 */
export async function createContract(
  input: ContractCreateInput,
  userId?: string,
): Promise<ContractDTO> {
  const space = await getActiveSpaceId();

  const proposal = await getProposal(input.proposalId);
  if (!proposal) throw new NotFoundError("Proposta não encontrada");
  if (proposal.status !== "ACCEPTED") {
    throw new BadRequestError(
      "A proposta precisa estar Aceita para gerar contrato",
    );
  }
  if (!proposal.clientId) {
    throw new BadRequestError("Essa proposta não tem cliente vinculado");
  }

  await assertClientNotBlocked(proposal.clientId);

  const client = await getClient(proposal.clientId);
  if (!client) throw new NotFoundError("Cliente não encontrado");
  if (!client.personType || !client.cpfCnpj) {
    throw new BadRequestError(
      "Preencha o tipo de pessoa e o CPF/CNPJ do cliente antes de gerar o contrato",
    );
  }

  const company = await getCompanyInfo();
  const startDate = new Date(`${input.startDate}T00:00:00`);
  const endDate = addMonths(startDate, monthsForCadence(input.duration));
  const endDateStr = endDate.toISOString().slice(0, 10);

  let content: string;
  let templateId: string | null = null;

  const template = input.templateId
    ? await getTemplate(input.templateId)
    : await ensureDefaultTemplate();

  if (template) {
    templateId = template.id;
    content = renderTemplate({
      templateContent: template.content,
      client,
      proposal,
      company,
      duration: input.duration,
      startDate: input.startDate,
      endDate: endDateStr,
    });
  } else {
    content = buildContractContent({
      client,
      proposal,
      company,
      duration: input.duration,
      startDate: input.startDate,
      endDate: endDateStr,
      autoRenew: input.autoRenew ?? true,
    });
  }

  const c = await prisma.contract.create({
    data: {
      tenantId: TENANT_ID,
      space,
      clientId: client.id,
      proposalId: proposal.id,
      templateId,
      shareToken: randomUUID(),
      title: proposal.title,
      duration: input.duration,
      startDate,
      endDate,
      autoRenew: input.autoRenew ?? true,
      totalValue: proposal.total,
      content,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  return toContractDTO(c);
}

export async function updateContract(
  id: string,
  input: ContractUpdateInput,
): Promise<ContractDTO> {
  const existing = await getContract(id);
  if (!existing) throw new NotFoundError("Contrato não encontrado");

  const duration = input.duration ?? existing.duration;
  const startDate = input.startDate
    ? new Date(`${input.startDate}T00:00:00`)
    : new Date(existing.startDate);
  const recomputeEndDate =
    input.duration !== undefined || input.startDate !== undefined;
  const endDate = recomputeEndDate
    ? addMonths(startDate, monthsForCadence(duration))
    : undefined;

  const data: Prisma.ContractUncheckedUpdateInput = {
    ...(input.duration !== undefined ? { duration: input.duration } : {}),
    ...(input.startDate !== undefined ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    ...(input.autoRenew !== undefined ? { autoRenew: input.autoRenew } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.content !== undefined ? { content: input.content } : {}),
  };

  const c = await prisma.contract.update({
    where: { id },
    data,
    include: includeClient,
  });
  return toContractDTO(c);
}

export async function softDeleteContract(id: string): Promise<void> {
  const existing = await getContract(id);
  if (!existing) throw new NotFoundError("Contrato não encontrado");
  await prisma.contract.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/** Garante o token persistente necessário para compartilhar contratos antigos. */
export async function ensureContractShareToken(
  id: string,
): Promise<ContractDTO> {
  const existing = await getContract(id);
  if (!existing) throw new NotFoundError("Contrato não encontrado");
  if (existing.shareToken) return existing;

  const c = await prisma.contract.update({
    where: { id },
    data: { shareToken: randomUUID() },
    include: includeClient,
  });
  return toContractDTO(c);
}

/** Busca pública: o token aleatório é a única credencial do link digital. */
export async function getContractByShareToken(
  shareToken: string,
): Promise<ContractDTO | null> {
  const c = await prisma.contract.findFirst({
    where: { shareToken, tenantId: TENANT_ID, deletedAt: null },
    include: includeClient,
  });
  return c ? toContractDTO(c) : null;
}
