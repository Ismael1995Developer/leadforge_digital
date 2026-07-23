/**
 * Repositório do módulo Contratos — gerado a partir de uma Proposta aceita.
 * Escopado pelo espaço ativo; soft delete.
 */

import { randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import type { Contract, Prisma } from "@prisma/client";
import { NotFoundError, BadRequestError } from "@/lib/api";
import { canTransition } from "./status";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { isSpaceId } from "@/lib/spaces/config";
import type { SpaceId } from "@/lib/spaces/config";
import { addMonths, monthsForCadence } from "@/lib/shared/recurrence";
import { getProposal } from "@/lib/propostas/repository";
import type { ProposalItem } from "@/lib/propostas/types";
import { getClient } from "@/lib/clientes/repository";
import { assertClientNotBlocked } from "@/lib/clientes/blocking";
import { getCompanyInfo } from "@/lib/empresa/repository";
import { buildContractContent } from "./template";
import { renderTemplate } from "./template-render";
import { getTemplate, ensureDefaultTemplate } from "./template-repository";
import { listClausesForServices } from "./clause-repository";
import { dedupeAndOrderClauses } from "./composicao";
import { recordContractVersion } from "./versioning";
import { isDueForRenewal, computeRenewalAmount } from "./renovacao";
import { computeDueDate, mapTemplateDependenciesToTasks } from "./ativacao";
import { createInvoice } from "@/lib/financeiro/repository";
import { createTask, updateTask } from "@/lib/tarefas/repository";
import { listActivityTemplates } from "@/lib/comercial/atividades";
import { createContractedService } from "@/lib/clientes/servicos-contratados";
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
    signedAt: c.signedAt ? c.signedAt.toISOString() : null,
    renewalAdjustmentPct:
      c.renewalAdjustmentPct == null ? null : Number(c.renewalAdjustmentPct),
    clientName: c.client?.companyName ?? null,
    clientWhatsapp: c.client?.whatsapp ?? null,
  };
}

const includeClient = {
  client: { select: { companyName: true, whatsapp: true } },
} satisfies Prisma.ContractInclude;

/**
 * Resolve os serviços "de fato" cobertos pela proposta: itens `kind:
 * "service"` contribuem direto; itens `kind: "combo"` contribuem com TODOS
 * os serviços que compõem o combo (join ComboService). Usado pra buscar as
 * cláusulas atribuídas a cada serviço (§15) — sem isso, um combo vendido
 * não traria nenhuma cláusula específica pro contrato.
 */
async function resolveServiceIds(items: ProposalItem[]): Promise<string[]> {
  const serviceIds = new Set<string>();
  const comboIds: string[] = [];
  for (const item of items) {
    if (item.kind === "service") serviceIds.add(item.refId);
    else comboIds.push(item.refId);
  }
  if (comboIds.length) {
    const comboServices = await prisma.comboService.findMany({
      where: { comboId: { in: comboIds } },
      select: { serviceId: true },
    });
    for (const cs of comboServices) serviceIds.add(cs.serviceId);
  }
  return [...serviceIds];
}

/** Cláusulas compostas (dedupe + ordenadas) dos serviços de uma proposta. */
async function serviceClausesForProposal(
  items: ProposalItem[],
): Promise<{ title: string; content: string }[]> {
  const serviceIds = await resolveServiceIds(items);
  const attachments = await listClausesForServices(serviceIds);
  return dedupeAndOrderClauses(attachments).map((c) => ({
    title: c.title,
    content: c.content,
  }));
}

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

export async function getContract(
  id: string,
  spaceOverride?: SpaceId,
): Promise<ContractDTO | null> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const c = await prisma.contract.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeClient,
  });
  return c ? toContractDTO(c) : null;
}

/**
 * Gera o contrato a partir de uma Proposta ACEITA: busca a proposta + o
 * cliente vinculado, exige CPF/CNPJ já preenchido no cliente (a UI deve
 * garantir isso antes de chamar), monta o texto via template + cláusulas
 * atribuídas aos serviços da proposta (§15) e grava `title`/`totalValue`
 * como snapshot da proposta. Registra a v1 no histórico (ContractVersion).
 */
export async function createContract(
  input: ContractCreateInput,
  userId?: string,
  spaceOverride?: SpaceId,
): Promise<ContractDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());

  const proposal = await getProposal(input.proposalId, spaceOverride);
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
  const serviceClauses = await serviceClausesForProposal(proposal.items);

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
      serviceClauses,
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
      serviceClauses,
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
      renewalAdjustmentPct: input.renewalAdjustmentPct ?? null,
      createdById: userId ?? null,
    },
    include: includeClient,
  });
  let dto = toContractDTO(c);
  const version = await recordContractVersion(
    c.id,
    dto.content,
    dto.totalValue,
    dto.status,
    userId,
  );
  if (version !== null) dto = { ...dto, version };
  return dto;
}

/** Auditoria da assinatura interna (§15) — nunca vem de payload JSON
 *  externo, só é preenchida internamente por signContractByShareToken. */
export interface ContractSignAudit {
  signedAt: Date;
  signedIp: string | null;
  signedUserAgent: string | null;
  signedVersion: number;
  signedByName: string | null;
  signedByDocument: string | null;
}

export async function updateContract(
  id: string,
  input: ContractUpdateInput,
  userId?: string,
  spaceOverride?: SpaceId,
  auditData?: ContractSignAudit,
): Promise<ContractDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const existing = await getContract(id, space);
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
    ...(input.renewalAdjustmentPct !== undefined
      ? { renewalAdjustmentPct: input.renewalAdjustmentPct }
      : {}),
    ...(auditData
      ? {
          signedAt: auditData.signedAt,
          signedIp: auditData.signedIp,
          signedUserAgent: auditData.signedUserAgent,
          signedVersion: auditData.signedVersion,
          signedByName: auditData.signedByName,
          signedByDocument: auditData.signedByDocument,
        }
      : {}),
  };

  const c = await prisma.contract.update({
    where: { id },
    data,
    include: includeClient,
  });
  let dto = toContractDTO(c);

  // Só o texto do contrato dispara uma nova versão (§15) — mudar status pelo
  // dropdown do painel ou renovar datas não é uma mudança de "conteúdo".
  if (input.content !== undefined) {
    const version = await recordContractVersion(
      id,
      dto.content,
      dto.totalValue,
      dto.status,
      userId,
    );
    if (version !== null) dto = { ...dto, version };
  }

  return dto;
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

/** Transiciona DRAFT → SENT ao abrir o link público (idempotente). */
export async function markSentByShareToken(
  shareToken: string,
): Promise<ContractDTO | null> {
  const c = await prisma.contract.findFirst({
    where: {
      shareToken,
      tenantId: TENANT_ID,
      deletedAt: null,
      status: "DRAFT",
    },
  });
  if (!c) return null;
  const updated = await prisma.contract.update({
    where: { id: c.id },
    data: { status: "SENT" },
    include: includeClient,
  });
  return toContractDTO(updated);
}

/** Transiciona DRAFT → SENT explicitamente (ação intencional do admin,
 *  mesmo padrão de sendProposal). No-op se o contrato já não estiver em DRAFT. */
export async function sendContract(id: string): Promise<ContractDTO> {
  const existing = await getContract(id);
  if (!existing) throw new NotFoundError("Contrato não encontrado");
  if (!canTransition(existing.status, "SENT")) return existing;

  const c = await prisma.contract.update({
    where: { id },
    data: { status: "SENT" },
    include: includeClient,
  });
  return toContractDTO(c);
}

/**
 * Assinatura/aceite público auditado (§15) — valida a transição de estado
 * antes de aplicar e captura IP/user-agent/versão vigente/identificação
 * autodeclarada do signatário. Sem provedor de assinatura eletrônica real
 * (decisão travada — fica pra sub-fase 8b). Lança BadRequestError quando o
 * contrato não pode mais ser assinado (já assinado ou cancelado).
 */
export async function signContractByShareToken(
  shareToken: string,
  audit: {
    ip: string | null;
    userAgent: string | null;
    signedByName: string | null;
    signedByDocument: string | null;
  },
): Promise<ContractDTO> {
  const contract = await getContractByShareToken(shareToken);
  if (!contract) throw new NotFoundError("Contrato não encontrado");

  if (!canTransition(contract.status, "SIGNED")) {
    throw new BadRequestError(
      contract.status === "SIGNED"
        ? "Este contrato já foi assinado."
        : "Este contrato não está mais disponível para assinatura.",
    );
  }

  const space = isSpaceId(contract.space) ? contract.space : "marketing";
  const signed = await updateContract(
    contract.id,
    { status: "SIGNED" },
    undefined,
    space,
    {
      signedAt: new Date(),
      signedIp: audit.ip,
      signedUserAgent: audit.userAgent,
      signedVersion: contract.version,
      signedByName: audit.signedByName,
      signedByDocument: audit.signedByDocument,
    },
  );

  // Ativação automática (§17-19): gera serviços contratados + tarefas a
  // partir dos templates de execução. Nunca bloqueia a assinatura — o
  // cliente já assinou, um template ausente/erro num serviço específico
  // não pode desfazer isso (mesmo princípio do hook de auto-geração de
  // contrato na Fase 8: a ação do cliente sempre se completa).
  try {
    await activateClientFromContract(signed, space);
  } catch (err) {
    console.error(
      `[contratos] Falha na ativação automática do contrato ${signed.id}:`,
      err,
    );
  }

  return signed;
}

/**
 * Ativação automática (§17-19): resolve os serviços da proposta de origem
 * (serviço direto + serviços dos combos, mesmo padrão de resolveServiceIds
 * usado na composição de cláusulas), cria um ContractedService por serviço
 * (idempotente) e gera as Tasks a partir dos ActivityTemplate de cada
 * serviço. Idempotente no nível do contrato inteiro: se já existe QUALQUER
 * Task com este `contractId`, não reprocessa (mesmo princípio de
 * syncProposalInvoice em propostas/repository.ts).
 */
export async function activateClientFromContract(
  contract: ContractDTO,
  spaceOverride?: SpaceId,
): Promise<void> {
  const alreadyActivated = await prisma.task.findFirst({
    where: { contractId: contract.id, deletedAt: null },
    select: { id: true },
  });
  if (alreadyActivated) return;

  if (!contract.proposalId) return;
  const proposal = await getProposal(contract.proposalId, spaceOverride);
  if (!proposal) return;

  const space: SpaceId =
    spaceOverride ?? (isSpaceId(contract.space) ? contract.space : "marketing");
  const serviceIds = await resolveServiceIds(proposal.items);

  const ref: ServiceActivationRef = {
    clientId: contract.clientId,
    space,
    startDate: new Date(contract.startDate),
    contractId: contract.id,
  };
  for (const serviceId of serviceIds) {
    try {
      await activateOneService(ref, serviceId);
    } catch (err) {
      console.error(
        `[contratos] Falha ao ativar o serviço ${serviceId} do contrato ${contract.id}:`,
        err,
      );
    }
  }
}

/**
 * Origem de uma ativação — o mesmo motor de tarefas serve para os dois
 * caminhos: contrato assinado (recorrente/híbrido) e cobrança avulsa de 24h
 * paga (proposta sem recorrência). Só um dos ids de origem vem preenchido; é
 * ele que carrega a idempotência (ContractedService + Task nascem com ele).
 */
interface ServiceActivationRef {
  clientId: string;
  space: SpaceId;
  startDate: Date;
  contractId?: string | null;
  proposalId?: string | null;
}

async function activateOneService(
  ref: ServiceActivationRef,
  serviceId: string,
): Promise<void> {
  const service = await prisma.service.findFirst({
    where: { id: serviceId },
    select: { id: true, name: true },
  });
  if (!service) return;

  await createContractedService(
    {
      clientId: ref.clientId,
      contractId: ref.contractId ?? null,
      proposalId: ref.proposalId ?? null,
      serviceId: service.id,
      serviceName: service.name,
    },
    ref.space,
  );

  const templates = await listActivityTemplates(service.id);
  if (templates.length === 0) return;

  const templateIdToTaskId = new Map<string, string>();

  for (const template of templates) {
    const task = await createTask(
      {
        title: template.title,
        description: template.description ?? undefined,
        clientId: ref.clientId,
        dueDate: computeDueDate(ref.startDate, template.dayOffset)
          .toISOString()
          .slice(0, 10),
        teamRoleId: template.teamRoleId ?? undefined,
        slaHours: template.slaHours ?? undefined,
        approvalType: template.approvalType,
        contractId: ref.contractId ?? undefined,
        proposalId: ref.proposalId ?? undefined,
      },
      undefined,
      ref.space,
    );
    templateIdToTaskId.set(template.id, task.id);
  }

  const dependencies = mapTemplateDependenciesToTasks(
    templates,
    templateIdToTaskId,
  );
  for (const { taskId, dependsOnTaskId } of dependencies) {
    await updateTask(taskId, { dependsOnId: dependsOnTaskId }, ref.space);
  }
}

/**
 * Libera os serviços de uma proposta AVULSA (sem recorrência) quando a
 * cobrança de 24h é paga online no prazo — mesmo motor de tarefas do
 * contrato, mas chaveado por proposta (não há contrato neste caminho).
 * Idempotente: se já existe QUALQUER Task desta proposta, não reprocessa.
 * `startDate` = data do pagamento (o relógio das atividades começa quando o
 * serviço é efetivamente liberado). Silencioso: chamado do webhook de
 * pagamento, nunca pode derrubar a baixa da fatura.
 */
export async function activateServicesForPaidProposal(
  proposalId: string,
  space: SpaceId,
  paidAt: Date,
): Promise<void> {
  const alreadyActivated = await prisma.task.findFirst({
    where: { proposalId, deletedAt: null },
    select: { id: true },
  });
  if (alreadyActivated) return;

  const proposal = await getProposal(proposalId, space);
  if (!proposal || !proposal.clientId) return;

  const serviceIds = await resolveServiceIds(proposal.items);
  const ref: ServiceActivationRef = {
    clientId: proposal.clientId,
    space,
    startDate: paidAt,
    proposalId,
  };
  for (const serviceId of serviceIds) {
    try {
      await activateOneService(ref, serviceId);
    } catch (err) {
      console.error(
        `[contratos] Falha ao liberar o serviço ${serviceId} da proposta avulsa ${proposalId}:`,
        err,
      );
    }
  }
}

/**
 * Contratos assinados com renovação automática ligada, de UM espaço —
 * pra o cron iterar SPACE_IDS explicitamente (sem cookie/sessão pra
 * resolver o espaço ativo). Filtra os que já estão na janela de
 * antecedência da renovação (`isDueForRenewal`).
 */
export async function listContractsDueForRenewal(
  spaceOverride: SpaceId,
): Promise<ContractDTO[]> {
  const rows = await prisma.contract.findMany({
    where: {
      tenantId: TENANT_ID,
      space: spaceOverride,
      status: "SIGNED",
      autoRenew: true,
      deletedAt: null,
    },
    include: includeClient,
  });
  return rows.map(toContractDTO).filter((c) => isDueForRenewal(c));
}

/**
 * Renovação automática (§16): avança `endDate` um ciclo inteiro (mesma
 * cadência do contrato), aplica o reajuste opcional no `totalValue` e gera
 * uma Invoice de renovação vinculada ao contrato. Não regenera o texto do
 * contrato nem grava nova ContractVersion — a renovação é administrativa
 * (data/valor), não uma mudança do clausulado. No-op se o contrato não
 * estiver mais na janela de renovação (defesa contra corrida entre a
 * listagem e a chamada).
 */
export async function renewContract(
  id: string,
  spaceOverride?: SpaceId,
  userId?: string,
): Promise<ContractDTO | null> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const existing = await getContract(id, space);
  if (!existing || !isDueForRenewal(existing)) return null;

  const newTotal = computeRenewalAmount(
    existing.totalValue,
    existing.renewalAdjustmentPct,
  );
  const oldEndDate = new Date(existing.endDate);
  const newEndDate = addMonths(oldEndDate, monthsForCadence(existing.duration));

  const c = await prisma.contract.update({
    where: { id },
    data: { endDate: newEndDate, totalValue: newTotal },
    include: includeClient,
  });

  await createInvoice(
    {
      type: "RECEIVABLE",
      description: `${existing.title} — Renovação`,
      amount: newTotal,
      dueDate: oldEndDate.toISOString().slice(0, 10),
      clientId: existing.clientId,
      recurring: false,
      contractId: id,
      lineType: "RENEWAL",
    },
    userId,
    space,
  );

  return toContractDTO(c);
}
