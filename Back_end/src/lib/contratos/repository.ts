/**
 * Repositório do módulo Contratos — gerado a partir de uma Proposta aceita.
 * Escopado pelo espaço ativo; soft delete.
 */

import { randomUUID } from "crypto";
import { prisma } from "@backend/lib/prisma";
import type { Contract, ContractStatus, Prisma } from "@prisma/client";
import {
  NotFoundError,
  BadRequestError,
  ForbiddenError,
} from "@backend/lib/api";
import {
  canTransition,
  computeSignatureDeadline,
  isSignatureExpired,
  isValidContractEmail,
} from "./status";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getSpace, isSpaceId } from "@backend/lib/spaces/config";
import type { SpaceId } from "@backend/lib/spaces/config";
import { getSpaceLogo } from "@backend/lib/marca/repository";
import { getClientLogoForEmbedding } from "@backend/lib/marca/client-brand";
import { sendEmail } from "@backend/lib/email/sender";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { logCritical, logError } from "@backend/lib/observability/logger";
import { cancelPendingGatewayPaymentForInvoice } from "@backend/lib/pagamentos/cancel-invoice-payment";
import { contractEmail } from "./emails";
import { addMonths, monthsForCadence } from "@backend/lib/shared/recurrence";
import {
  completeProposalAfterSignature,
  getProposal,
  syncInvoicesForSignedContract,
} from "@backend/lib/propostas/repository";
import { ProposalNotInExpectedStatusError } from "@backend/lib/propostas/status";
import { initialSetupChargeSatisfied } from "@backend/lib/propostas/initial-charge-invoice";
import type {
  ProposalItem,
  ProposalPanelDTO,
} from "@backend/lib/propostas/types";
import { validateProposalBillingPlanState } from "@backend/lib/propostas/billing-plan";
import { getClient } from "@backend/lib/clientes/repository";
import type { ClientDTO } from "@backend/lib/clientes/types";
import { ensureKickoffTask } from "@backend/lib/clientes/kickoff";
import { ensureClientWelcomeEmail } from "@backend/lib/clientes/welcome";
import { getCompanyInfo } from "@backend/lib/empresa/repository";
import { buildContractContent } from "./template";
import { renderTemplate } from "./template-render";
import { getTemplate, ensureDefaultTemplate } from "./template-repository";
import { listClausesForServices } from "./clause-repository";
import { dedupeAndOrderClauses } from "./composicao";
import { recordContractVersion } from "./versioning";
import { isDueForRenewal, computeRenewalAmount } from "./renovacao";
import { computeDueDate, mapTemplateDependenciesToTasks } from "./ativacao";
import { createInvoice } from "@backend/lib/financeiro/repository";
import { createTask, updateTask } from "@backend/lib/tarefas/repository";
import { listActivityTemplates } from "@backend/lib/comercial/atividades";
import { createContractedService } from "@backend/lib/clientes/servicos-contratados";
import {
  extractExternalAddonSnapshots,
  parseExternalAddonSnapshots,
  syncContractFeatureEntitlements,
} from "@backend/lib/external-addons/entitlements";
import type {
  ContractDTO,
  ContractListFilters,
  ContractListStats,
} from "./types";
import { pageArgs, type Paginated } from "@backend/lib/shared/pagination";
import type { ContractCreateInput, ContractUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

function centsToDecimalString(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

type ContractWithClient = Contract & {
  client?: {
    companyName: string;
    whatsapp: string | null;
    email?: string | null;
  } | null;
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
    sentAt: c.sentAt ? c.sentAt.toISOString() : null,
    signatureDeadline: c.signatureDeadline
      ? c.signatureDeadline.toISOString()
      : null,
    renewalAdjustmentPct:
      c.renewalAdjustmentPct == null ? null : Number(c.renewalAdjustmentPct),
    externalAddonsSnapshot: parseExternalAddonSnapshots(
      c.externalAddonsSnapshot,
    ),
    clientName: c.client?.companyName ?? null,
    clientWhatsapp: c.client?.whatsapp ?? null,
    clientEmail: c.client?.email ?? null,
  };
}

const includeClient = {
  client: { select: { companyName: true, whatsapp: true, email: true } },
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
    else if (item.kind === "combo") comboIds.push(item.refId);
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

function contractListWhere(
  space: string,
  filters: ContractListFilters,
): Prisma.ContractWhereInput {
  const where: Prisma.ContractWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
  };
  if (filters.status) where.status = filters.status;
  if (filters.q) {
    where.title = { contains: filters.q.trim(), mode: "insensitive" };
  }
  return where;
}

/** Página da lista (Feature-045.4: antes trazia todos os contratos). */
export async function listContracts(
  filters: ContractListFilters = {},
): Promise<Paginated<ContractDTO>> {
  const space = await getActiveSpaceId();
  const where = contractListWhere(space, filters);
  const { page, pageSize, skip, take } = pageArgs(
    filters.page,
    filters.pageSize,
  );
  const [rows, total] = await Promise.all([
    prisma.contract.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: includeClient,
      skip,
      take,
    }),
    prisma.contract.count({ where }),
  ]);
  return { items: rows.map(toContractDTO), total, page, pageSize };
}

/** Indicadores de TODOS os contratos do filtro, agregados no banco. */
export async function getContractListStats(
  filters: ContractListFilters = {},
): Promise<ContractListStats> {
  const space = await getActiveSpaceId();
  const where = contractListWhere(space, filters);
  const [count, signed, sum] = await Promise.all([
    prisma.contract.count({ where }),
    prisma.contract.count({ where: { AND: [where, { status: "SIGNED" }] } }),
    prisma.contract.aggregate({ where, _sum: { totalValue: true } }),
  ]);
  return { count, signed, total: Number(sum._sum.totalValue ?? 0) };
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
/**
 * Lock advisory pra serializar a CRIAÇÃO de Contract da mesma Proposal
 * (PR9A — antes `createContract` só tinha um `findFirst` + `create` sem
 * lock nem transação: 2 chamadas concorrentes — duplo aceite, ou o botão
 * manual "gerar contrato" disputando com o pós-aceite automático — podiam
 * ambas passar pela checagem de "já existe contrato ativo?" antes de
 * qualquer uma commitar, criando 2 Contracts pra mesma proposta). Key
 * namespaçada `contract-create:<tenant>:<space>:<proposalId>` — própria e
 * isolada; `createContract` nunca adquire nenhum outro lock (
 * `crm-stage-transition`/`proposal-current`/`proposal-send`) na mesma
 * transação, preservando a ordem já auditada dos locks existentes.
 */
async function acquireContractCreateLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  proposalId: string,
): Promise<void> {
  const key = `contract-create:${tenantId}:${space}:${proposalId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * Hotfix pós-#283 (item 3/4/9, recorrente): extraído de `createContract`
 * pra devolver TAMBÉM se esta chamada foi quem criou o Contract, ou se ele
 * já existia (vencido por outra chamada/reconciliador) — sem essa
 * distinção, `generateAndSendContractForAccepted` não tinha como decidir
 * com segurança se deve enviar o e-mail (item 5: só a chamada que
 * REALMENTE criou pode enviar; reenviar pra um Contract que já existia é
 * papel exclusivo do botão "Reenviar" do painel).
 *
 * Também fecha o TOCTOU do item 3: a checagem "proposal.status ===
 * ACCEPTED" original acontecia UMA vez, bem no início, fora de qualquer
 * lock — nada impedia um operador cancelar a Proposal DEPOIS dessa
 * checagem e ANTES do Contract.create (ex.: reconciliador demorado
 * enquanto monta o template/conteúdo, que é trabalho caro e roda fora do
 * lock de propósito). Agora, IMEDIATAMENTE depois de adquirir o lock
 * `contract-create` (1ª instrução da transação) e ANTES de checar
 * "já existe?"/criar, relê a Proposal com `SELECT ... FOR UPDATE` (mesmo
 * idioma de `sendProposalByEmail`, propostas/repository.ts) — se ela não
 * estiver mais ACCEPTED (cancelada, deletada, outro tenant/space), lança
 * `ProposalNotInExpectedStatusError` (propostas/status.ts, compartilhada
 * com o gate equivalente de `syncProposalInvoice`) e NUNCA cria o Contract.
 */
/**
 * Hotfix pós-#284 (item 2): extraído de `createContractWithOutcome` pra
 * virar a ÚNICA fonte de verdade sobre "esta Proposal está pronta pra
 * gerar contrato?" — reaproveitada tal e qual pelo classificador read-only
 * do reconciliador (`comercial/reconciliacao.ts`), nunca uma validação
 * paralela que possa divergir. Lança exatamente o que
 * `createContractWithOutcome` já lançava pra cada caso; quem só quer
 * classificar (sem criar nada) chama isto dentro de um try/catch.
 */
export type ProposalReadyForContractInput = Pick<
  ProposalPanelDTO,
  | "status"
  | "clientId"
  | "billingPlanVersion"
  | "contractTermMonths"
  | "recurringCadenceMonths"
  | "setupInstallmentCount"
  | "setupInstallmentCadenceMonths"
  | "commercialTermsSnapshot"
  | "items"
  | "discount"
>;

export function assertProposalReadyForContract(
  proposal: ProposalReadyForContractInput,
) {
  if (proposal.status !== "ACCEPTED") {
    // Hotfix pós-#283 (item 3/9): MESMA classe de erro da releitura sob
    // lock mais abaixo — esta é só a checagem RÁPIDA (fora do lock, antes
    // do trabalho caro de template/cliente), nunca a autoridade final, mas
    // precisa sinalizar exatamente o mesmo caso pra quem chama (ex.:
    // `generateAndSendContractForAccepted` distingue isso de qualquer
    // outro erro via `instanceof`).
    throw new ProposalNotInExpectedStatusError("ACCEPTED");
  }
  if (!proposal.clientId) {
    throw new BadRequestError("Essa proposta não tem cliente vinculado");
  }
  return proposal.billingPlanVersion === 2
    ? validateProposalBillingPlanState({
        billingPlanVersion: proposal.billingPlanVersion,
        contractTermMonths: proposal.contractTermMonths,
        recurringCadenceMonths: proposal.recurringCadenceMonths,
        setupInstallmentCount: proposal.setupInstallmentCount,
        setupInstallmentCadenceMonths: proposal.setupInstallmentCadenceMonths,
        commercialTermsSnapshot: proposal.commercialTermsSnapshot,
        items: proposal.items,
        discountPercent: proposal.discount,
      })
    : null;
}

/**
 * Hotfix pós-#284 (item 2): mesma extração, pro lado do Client — bloqueio,
 * existência, e dados obrigatórios pro contrato (personType/cpfCnpj).
 * Assim como `assertProposalReadyForContract`, é a MESMA função chamada
 * pela criação real e pelo classificador read-only.
 */
/**
 * Hotfix pós-#284 (item 2/13): checagens de CAMPO puras, sem acesso a
 * banco — extraídas pra serem chamadas tanto sobre um `ClientDTO` já
 * buscado (caminho real, um cliente por chamada) quanto sobre uma linha
 * de `Client` pré-buscada EM BATCH pelo classificador do reconciliador
 * (item 13: sem N+1 — nunca um `getClient`/`assertClientNotBlocked` por
 * Proposal candidata numa página inteira).
 */
export function assertClientDataReadyForContract(client: {
  personType: string | null;
  cpfCnpj: string | null;
  billingBlocked: boolean;
}): void {
  if (client.billingBlocked) {
    throw new ForbiddenError(
      "Cliente bloqueado por inadimplência. Regularize as faturas em atraso antes de criar novos lançamentos.",
    );
  }
  if (!client.personType || !client.cpfCnpj) {
    throw new BadRequestError(
      "Preencha o tipo de pessoa e o CPF/CNPJ do cliente antes de gerar o contrato",
    );
  }
}

export async function assertClientReadyForContract(
  clientId: string,
  space: SpaceId,
): Promise<ClientDTO> {
  const client = await getClient(clientId, space);
  if (!client) throw new NotFoundError("Cliente não encontrado");
  assertClientDataReadyForContract(client);
  return client;
}

export async function createContractWithOutcome(
  input: ContractCreateInput,
  userId?: string,
  spaceOverride?: SpaceId,
): Promise<{ contract: ContractDTO; created: boolean }> {
  const space = spaceOverride ?? (await getActiveSpaceId());

  const proposal = await getProposal(input.proposalId, spaceOverride);
  if (!proposal) throw new NotFoundError("Proposta não encontrada");
  const billingPlan = assertProposalReadyForContract(proposal);

  // Checagem RÁPIDA, fora do lock — evita o trabalho caro abaixo (render de
  // template, fetch de cliente/empresa) no caminho comum de retry onde o
  // contrato já existe. NUNCA é a garantia final: só otimização. A garantia
  // de verdade é a releitura sob o lock, mais abaixo (PR9A, item 5).
  const activeEarly = await prisma.contract.findFirst({
    where: {
      tenantId: TENANT_ID,
      space,
      proposalId: proposal.id,
      deletedAt: null,
      status: { in: ["DRAFT", "SENT", "SIGNED"] },
    },
    include: includeClient,
    orderBy: { createdAt: "desc" },
  });
  if (activeEarly) {
    return { contract: toContractDTO(activeEarly), created: false };
  }

  const client = await assertClientReadyForContract(proposal.clientId!, space);

  const company = await getCompanyInfo();
  const startDate = new Date(`${input.startDate}T00:00:00`);
  const endDate = addMonths(
    startDate,
    billingPlan ? billingPlan.termMonths : monthsForCadence(input.duration),
  );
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

  // PR9A — garantia FINAL contra 2 Contracts pra mesma Proposal: a
  // checagem "rápida" acima é só otimização, nunca a autoridade. Sob o
  // lock (1ª instrução da transação), relê o Contract ativo mais uma vez
  // — se outra chamada venceu a corrida enquanto este processo montava o
  // conteúdo/template, retorna o existente em vez de criar um 2º.
  const outcome = await prisma.$transaction(async (tx) => {
    await acquireContractCreateLock(tx, TENANT_ID, space, proposal.id);

    // Hotfix pós-#283 (item 3/9): trava a própria linha da Proposal pela
    // duração inteira do claim — releitura logo abaixo via `tx.proposal`
    // enxerga o estado FRESCO e committed, nunca o snapshot capturado antes
    // do lock (o `proposal` de fora pode já estar obsoleto).
    await tx.$queryRaw`SELECT id FROM "Proposal" WHERE id = ${proposal.id} FOR UPDATE`;
    const freshProposal = await tx.proposal.findFirst({
      where: {
        id: proposal.id,
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
      },
      select: { status: true },
    });
    if (!freshProposal || freshProposal.status !== "ACCEPTED") {
      throw new ProposalNotInExpectedStatusError("ACCEPTED");
    }

    const active = await tx.contract.findFirst({
      where: {
        tenantId: TENANT_ID,
        space,
        proposalId: proposal.id,
        deletedAt: null,
        status: { in: ["DRAFT", "SENT", "SIGNED"] },
      },
      include: includeClient,
      orderBy: { createdAt: "desc" },
    });
    if (active) {
      return { created: false as const, contract: active };
    }

    const created = await tx.contract.create({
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
        totalValue: billingPlan
          ? centsToDecimalString(billingPlan.contractTotalCents)
          : proposal.total,
        content,
        renewalAdjustmentPct: input.renewalAdjustmentPct ?? null,
        externalAddonsSnapshot: extractExternalAddonSnapshots(
          proposal.items,
        ) as unknown as Prisma.InputJsonValue,
        // Prazo de assinatura conta da geração (§ fluxo comercial): o
        // contrato nasce já com a data limite, e é ela que a rotina de
        // expiração lê.
        signatureDeadline: computeSignatureDeadline(),
        createdById: userId ?? null,
      },
      include: includeClient,
    });
    return { created: true as const, contract: created };
  });

  if (!outcome.created) {
    return { contract: toContractDTO(outcome.contract), created: false };
  }

  const c = outcome.contract;
  let dto = toContractDTO(c);
  const version = await recordContractVersion(
    c.id,
    dto.content,
    dto.totalValue,
    dto.status,
    userId,
  );
  if (version !== null) dto = { ...dto, version };

  await logCommercialEvent({
    space,
    type: "contract.generated",
    message: `Contrato "${dto.title}" gerado a partir da proposta aceita.`,
    proposalId: proposal.id,
    contractId: dto.id,
    metadata: { signatureDeadline: dto.signatureDeadline },
    userId,
  });
  return { contract: dto, created: true };
}

/** Wrapper compatível — todos os callers existentes continuam recebendo só
 *  o `ContractDTO` (comportamento idêntico ao de antes do hotfix pós-#283).
 *  Quem precisa saber se ESTA chamada criou o Contract (ou se já existia)
 *  usa `createContractWithOutcome` diretamente — hoje só
 *  `generateAndSendContractForAccepted`. */
export async function createContract(
  input: ContractCreateInput,
  userId?: string,
  spaceOverride?: SpaceId,
): Promise<ContractDTO> {
  const { contract } = await createContractWithOutcome(
    input,
    userId,
    spaceOverride,
  );
  return contract;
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

  // Cancelar não é só trocar um campo: precisa interromper a cobrança. O
  // painel muda o status por um dropdown genérico, então a regra tem que estar
  // aqui — senão dava para cancelar o contrato pela interface e deixar as
  // faturas pendentes seguindo o ciclo normal de cobrança.
  if (
    input.status === "CANCELLED" &&
    existing.status !== "CANCELLED" &&
    existing.status !== "CANCELLED_BY_EXPIRATION"
  ) {
    const { contract } = await cancelContract(id, {
      reason: "manual",
      userId,
      spaceOverride: space,
    });
    return contract;
  }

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
  spaceOverride?: SpaceId,
): Promise<ContractDTO> {
  const existing = await getContract(id, spaceOverride);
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

/**
 * Envia (ou reenvia) o contrato por e-mail com o link de assinatura, e
 * transiciona DRAFT → SENT (= AGUARDANDO_ASSINATURA).
 *
 * Regra que o fluxo comercial exige: uma falha de e-mail NUNCA apaga nem
 * bloqueia o contrato já gerado. O documento continua na aba de Contratos com
 * o link disponível pra copiar e pro reenvio — por isso a falha de envio é
 * devolvida como um resultado (`sent: false` + `error`), não como exceção.
 *
 * O prazo de assinatura conta da geração e NÃO é reiniciado por um reenvio:
 * reenviar um contrato não deveria dar mais 48h ao cliente toda vez.
 */
export async function sendContract(
  id: string,
  opts: {
    resend?: boolean;
    userId?: string;
    // Espaço da proposta/contrato já conhecido pelo chamador — sem isso,
    // getContract cai no getActiveSpaceId() (cookie), que no aceite PÚBLICO
    // não existe → o contrato recém-criado em outro espaço não é encontrado.
    // Omitido, comportamento idêntico ao anterior.
    spaceOverride?: SpaceId;
  } = {},
): Promise<{
  contract: ContractDTO;
  sent: boolean;
  sentTo?: string;
  error?: string;
}> {
  const existing = await getContract(id, opts.spaceOverride);
  if (!existing) throw new NotFoundError("Contrato não encontrado");

  const email = existing.clientEmail;
  if (!isValidContractEmail(email)) {
    // Não é falha de infraestrutura: é cadastro incompleto, e a mensagem
    // precisa dizer o que fazer.
    throw new BadRequestError(
      "O cliente não tem e-mail válido cadastrado. Cadastre ou corrija o e-mail do cliente para enviar o contrato.",
    );
  }

  const contract = await ensureContractShareToken(id, opts.spaceOverride);
  const link = buildContractLink(contract.shareToken as string);
  const brandName = isSpaceId(contract.space)
    ? getSpace(contract.space).name
    : "LeadForge";
  // Logo do Space em destaque + selo secundário do cliente ("em parceria
  // com") — os dois `null` graciosamente quando não houver, sem bloquear o
  // envio (Contract.clientId é obrigatório, então este SEMPRE resolve algo).
  const [spaceLogo, clientLogo] = await Promise.all([
    getSpaceLogo(contract.space),
    getClientLogoForEmbedding(contract.clientId),
  ]);
  const spaceLogoUrl = spaceLogo
    ? `${emailAssetBaseUrl()}/api/marca/${contract.space}/logo`
    : null;
  const clientLogoUrl = clientLogo
    ? `${emailAssetBaseUrl()}/api/public/clientes/${contract.clientId}/logo`
    : null;

  const { subject, html } = contractEmail({
    brandName,
    spaceLogoUrl,
    clientName: contract.clientName ?? null,
    clientLogoUrl,
    title: contract.title,
    deadline: contract.signatureDeadline
      ? formatDeadline(contract.signatureDeadline)
      : null,
    link,
    resend: opts.resend,
  });

  // NO_CC: o HTML inclui link de assinatura (/contrato/[token]).
  // senderProfile PROPOSALS via registry — From alias; envelope intacto.
  const dispatch = await resolveEmailDispatch({
    eventKey: "contract.sent",
    tenantId: contract.tenantId,
    space: contract.space,
    to: email as string,
    clientId: contract.clientId,
  });
  const sent = await sendEmail({
    to: email as string,
    subject,
    html,
    ...(dispatch.senderProfile
      ? { senderProfile: dispatch.senderProfile }
      : {}),
    ...(dispatch.cc.length > 0 ? { cc: dispatch.cc } : {}),
  });
  if (!sent.success) {
    // Hotfix PR9D (P2 remanescente): `sent.error` é o texto CRU devolvido
    // pelo provedor SMTP (ex.: "550 Recipient rejected <email@...>") — pode
    // conter o próprio e-mail do destinatário ou outro dado do provedor.
    // Só removeu o e-mail explícito não bastava (o resto do #288): a
    // mensagem da timeline agora é sempre genérica, nunca inclui
    // `sent.error`. O detalhe continua disponível pra quem chamou, no
    // retorno da própria função (`error` abaixo) — só não é PERSISTIDO.
    await logCommercialEvent({
      space: contract.space,
      type: "contract.send_failed",
      message: `Falha ao enviar o contrato "${contract.title}". O contrato segue disponível para copiar o link ou reenviar.`,
      proposalId: contract.proposalId,
      contractId: contract.id,
      userId: opts.userId,
    });
    return {
      contract,
      sent: false,
      error:
        sent.error ||
        "Não foi possível enviar o e-mail. O contrato foi gerado e continua disponível para copiar o link ou reenviar.",
    };
  }

  // Só promove o status depois do envio bem-sucedido; `sentAt` marca o
  // PRIMEIRO envio (o reenvio não sobrescreve — é o primeiro que ancora o
  // prazo).
  const updated = await prisma.contract.update({
    where: { id },
    data: {
      ...(canTransition(contract.status, "SENT") ? { status: "SENT" } : {}),
      ...(contract.sentAt ? {} : { sentAt: new Date() }),
    },
    include: includeClient,
  });

  // Hotfix PR9D (PII): idem — nunca o e-mail na timeline comercial.
  await logCommercialEvent({
    space: contract.space,
    type: "contract.sent",
    message: `Contrato "${contract.title}" ${opts.resend ? "reenviado" : "enviado"}.`,
    proposalId: contract.proposalId,
    contractId: contract.id,
    userId: opts.userId,
  });

  return {
    contract: toContractDTO(updated),
    sent: true,
    sentTo: email as string,
  };
}

/** Link público de assinatura (garante o token). Pro botão "Copiar link". */
export async function getOrCreateContractLink(id: string): Promise<string> {
  const contract = await ensureContractShareToken(id);
  return buildContractLink(contract.shareToken as string);
}

export function buildContractLink(token: string): string {
  return `${emailAssetBaseUrl()}/contrato/${token}`;
}

/** Mesma base de `buildContractLink`, separada porque as URLs de logo
 *  (co-branding do e-mail) não são um "link do contrato". */
function emailAssetBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ||
    "https://leadforgedigital.com.br"
  );
}

function formatDeadline(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Reivindica atomicamente a transição SENT → SIGNED — só a assinatura
 * pública usa isto. Escrita condicional (mesmo padrão de updateProposal, Fase
 * 4.3B): grava só se o status lido em `contract` ainda for o mesmo no banco
 * (`WHERE id AND status = <lido>`); Postgres serializa updates concorrentes
 * na mesma linha, então só uma chamada "vence" — a outra recebe `count: 0` e
 * sabe, sem re-ler nada, que perdeu a corrida, sem nunca chegar a rodar
 * evento/ativação/cobrança mais de uma vez. `updateContract` (genérico —
 * painel, cancelContract, renovação) continua incondicional; esta função
 * existe justamente pra não estender a escrita condicional a esses outros
 * usos, que não têm o mesmo risco de duplo-clique/corrida do link público.
 */
async function claimContractSignature(
  contract: ContractDTO,
  space: SpaceId,
  auditData: ContractSignAudit,
): Promise<ContractDTO | null> {
  const claim = await prisma.contract.updateMany({
    where: { id: contract.id, status: contract.status },
    data: {
      status: "SIGNED",
      signedAt: auditData.signedAt,
      signedIp: auditData.signedIp,
      signedUserAgent: auditData.signedUserAgent,
      signedVersion: auditData.signedVersion,
      signedByName: auditData.signedByName,
      signedByDocument: auditData.signedByDocument,
    },
  });
  if (claim.count === 0) return null;
  return getContract(contract.id, space);
}

/**
 * Assinatura/aceite público auditado (§15) — valida a transição de estado
 * antes de aplicar e captura IP/user-agent/versão vigente/identificação
 * autodeclarada do signatário. Sem provedor de assinatura eletrônica real
 * (decisão travada — fica pra sub-fase 8b). Lança BadRequestError quando o
 * contrato não pode mais ser assinado (já assinado ou cancelado) — inclusive
 * quando uma chamada concorrente venceu a corrida pela assinatura primeiro.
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

  // Prazo estourado: fecha o contrato aqui mesmo em vez de aceitar a
  // assinatura. Sem esta checagem, um cliente que abrisse o link entre o
  // vencimento e a próxima rodada do cron ainda assinaria — e a assinatura
  // libera cobrança.
  if (isSignatureExpired(contract.signatureDeadline)) {
    await expireContract(contract.id, space);
    throw new BadRequestError(
      "O prazo para assinar este contrato expirou. Fale com nossa equipe para receber um novo contrato.",
    );
  }
  const signed = await claimContractSignature(contract, space, {
    signedAt: new Date(),
    signedIp: audit.ip,
    signedUserAgent: audit.userAgent,
    signedVersion: contract.version,
    signedByName: audit.signedByName,
    signedByDocument: audit.signedByDocument,
  });
  // count 0: outra chamada concorrente já reivindicou SENT → SIGNED entre a
  // leitura acima e esta escrita — mesma mensagem do canTransition, porque é
  // exatamente o mesmo desfecho pro cliente (contrato já assinado). Nenhum
  // efeito abaixo (evento, ativação, cobrança) roda pra quem perde a corrida.
  if (!signed) {
    throw new BadRequestError("Este contrato já foi assinado.");
  }

  // Hotfix PR9D (PII): nome/IP/User-Agent/documento do signatário NUNCA na
  // timeline comercial — já ficam integralmente no próprio Contract
  // (signedByName/signedByDocument/signedIp/signedUserAgent/signedAt), que
  // é o registro de auditoria da assinatura. A timeline só precisa saber
  // QUE foi assinado e QUANDO.
  await logCommercialEvent({
    space,
    type: "contract.signed",
    message: `Contrato "${signed.title}" assinado pelo cliente.`,
    proposalId: signed.proposalId,
    contractId: signed.id,
    metadata: { signedAt: signed.signedAt },
  });

  // Client Activation (Fase 9-PR2): assinatura do recorrente ativa o Client —
  // ACCEPTED não ativa mais (ver handleProposalAccepted). Best-effort: um
  // contrato já assinado nunca é desfeito por causa de um efeito colateral
  // que falhou.
  try {
    await promoteClientOnContractSignature(signed, space);
  } catch (err) {
    console.error(
      `[contratos] Falha ao promover o cliente do contrato ${signed.id}:`,
      err,
    );
    // Best-effort continua (SIGNED não é desfeito), mas precisa ficar
    // operacionalmente visível — nunca só no console. Só ids, nunca
    // CPF/CNPJ/e-mail/telefone.
    try {
      await logCritical({
        scope: "contratos",
        action: "client-activation",
        error: err,
        message: `Contrato ${signed.id} assinado, mas a ativação do cliente falhou.`,
        tenantId: signed.tenantId,
        space,
        metadata: {
          contractId: signed.id,
          proposalId: signed.proposalId,
          clientId: signed.clientId,
        },
      });
    } catch {
      // logCritical não pode propagar — a assinatura já aconteceu.
    }
  }

  // Ativação automática (§17-19): gera serviços contratados + tarefas a
  // partir dos templates de execução. Nunca bloqueia a assinatura — o
  // cliente já assinou, um template ausente/erro num serviço específico
  // não pode desfazer isso (mesmo princípio do hook de auto-geração de
  // contrato na Fase 8: a ação do cliente sempre se completa). Ordem
  // restaurada (correção pós-#294, item 2): o guard de
  // `activateClientFromContract` agora exclui `type: "MEETING"` (item 1),
  // então a Task de Kickoff (criada acima, dentro de
  // `promoteClientOnContractSignature`) nunca é confundida com prova de
  // ativação operacional — a ordem entre os dois deixou de importar.
  try {
    await activateClientFromContract(signed, space);
  } catch (err) {
    console.error(
      `[contratos] Falha na ativação automática do contrato ${signed.id}:`,
      err,
    );
  }

  // Só agora a cobrança pode existir. Mesmo princípio da ativação: uma falha
  // aqui não desfaz a assinatura — o contrato assinado é o fato, e a fatura é
  // reprocessável (`releaseBillingForSignedContract` é idempotente).
  try {
    await releaseBillingForSignedContract(signed, space);
  } catch (err) {
    console.error(
      `[contratos] Falha ao liberar a cobrança do contrato ${signed.id}:`,
      err,
    );
    await logCommercialEvent({
      space,
      type: "billing.emission_failed",
      message: `Contrato assinado, mas a cobrança não pôde ser gerada: ${(err as Error).message}`,
      proposalId: signed.proposalId,
      contractId: signed.id,
    });
    // ERROR técnico complementa o evento comercial acima (fato de negócio),
    // nunca o substitui — mesmo princípio dos CRITICAL de pagamentos (Fase 7.9).
    try {
      await logError({
        scope: "financeiro",
        action: "billing-reprocess",
        error: err,
        message: `Contrato ${signed.id} assinado, mas a cobrança não pôde ser gerada.`,
        space,
        metadata: {
          contractId: signed.id,
          proposalId: signed.proposalId ?? undefined,
        },
      });
    } catch {
      // logError não deveria lançar — se lançar, não pode propagar (a
      // assinatura já está completa e o evento comercial já foi gravado).
    }
  }

  return signed;
}

/**
 * Libera a cobrança de um contrato ASSINADO: marca a proposta de origem como
 * CONCLUÍDA e gera as faturas (implantação + recorrente) a partir dela.
 *
 * Idempotente em dois níveis — o status da proposta só avança uma vez, e
 * `syncInvoicesForSignedContract` não duplica se já existir fatura da
 * proposta. É o que garante que reenvio de webhook, duplo clique no botão de
 * assinar ou reprocessamento manual não gerem cobrança repetida.
 */
export async function releaseBillingForSignedContract(
  contract: ContractDTO,
  spaceOverride?: SpaceId,
  userId?: string,
): Promise<void> {
  if (contract.status !== "SIGNED") {
    throw new BadRequestError(
      "A cobrança só pode ser liberada com o contrato assinado.",
    );
  }
  const space =
    spaceOverride ?? (isSpaceId(contract.space) ? contract.space : "marketing");
  if (!contract.proposalId) return;

  // Entitlement e derivado do snapshot congelado do contrato. A rotina e
  // idempotente e tambem cobre reprocessamento manual da liberacao.
  await syncContractFeatureEntitlements(contract.id, space);

  await completeProposalAfterSignature(contract.proposalId, space, userId);
  const created = await syncInvoicesForSignedContract(
    contract.proposalId,
    contract.id,
    space,
    userId,
  );

  if (created > 0) {
    await logCommercialEvent({
      space,
      type: "billing.released",
      message: `Cobrança liberada pela assinatura do contrato "${contract.title}" (${created} lançamento(s) gerado(s)).`,
      proposalId: contract.proposalId,
      contractId: contract.id,
      userId,
    });
  }
}

/**
 * Cancela um contrato e interrompe a cobrança dele.
 *
 * `reason: "expired"` é o cancelamento automático por falta de assinatura no
 * prazo (CANCELADO_POR_EXPIRAÇÃO); `"manual"` é a decisão de um operador.
 * Em ambos, nenhuma cobrança nova pode nascer (o portão fecha junto com o
 * status) e as pendentes são canceladas — inclusive no gateway, quando a API
 * permite. Cobrança já PAGA nunca é tocada automaticamente: estorno é outra
 * operação, com consequência financeira, e fica registrada para tratamento
 * administrativo.
 */
export async function cancelContract(
  id: string,
  opts: {
    reason?: "manual" | "expired";
    userId?: string;
    spaceOverride?: SpaceId;
  } = {},
): Promise<{
  contract: ContractDTO;
  cancelledInvoices: number;
  paidInvoices: number;
}> {
  const existing = await getContract(id, opts.spaceOverride);
  if (!existing) throw new NotFoundError("Contrato não encontrado");

  const reason = opts.reason ?? "manual";
  const target: ContractStatus =
    reason === "expired" ? "CANCELLED_BY_EXPIRATION" : "CANCELLED";

  // Já cancelado: não repete o trabalho nem duplica o log (idempotente).
  if (
    existing.status === "CANCELLED" ||
    existing.status === "CANCELLED_BY_EXPIRATION"
  ) {
    return { contract: existing, cancelledInvoices: 0, paidInvoices: 0 };
  }
  if (!canTransition(existing.status, target)) {
    throw new BadRequestError("Este contrato não pode ser cancelado.");
  }

  const space =
    opts.spaceOverride ??
    (isSpaceId(existing.space) ? existing.space : "marketing");

  const c = await prisma.$transaction(async (tx) => {
    const cancelled = await tx.contract.update({
      where: { id },
      data: { status: target },
      include: includeClient,
    });
    await tx.clientFeatureEntitlement.updateMany({
      where: {
        tenantId: TENANT_ID,
        space,
        contractId: id,
        active: true,
      },
      data: { active: false, endedAt: new Date() },
    });
    return cancelled;
  });
  const contract = toContractDTO(c);

  const billing = await cancelBillingForContract(id, space, opts.userId);

  await logCommercialEvent({
    space,
    type: reason === "expired" ? "contract.expired" : "contract.cancelled",
    message:
      reason === "expired"
        ? `Contrato "${contract.title}" cancelado automaticamente: prazo de assinatura expirado. Nenhuma cobrança foi emitida.`
        : `Contrato "${contract.title}" cancelado. ${billing.cancelled} cobrança(s) pendente(s) cancelada(s).`,
    proposalId: contract.proposalId,
    contractId: contract.id,
    metadata: { paidInvoices: billing.paid },
    userId: opts.userId,
  });

  return {
    contract,
    cancelledInvoices: billing.cancelled,
    paidInvoices: billing.paid,
  };
}

/** Atalho do cancelamento automático por prazo (usado pela rotina agendada). */
export async function expireContract(
  id: string,
  spaceOverride?: SpaceId,
): Promise<ContractDTO> {
  const { contract } = await cancelContract(id, {
    reason: "expired",
    spaceOverride,
  });
  return contract;
}

/**
 * Cancela as cobranças de um contrato: faturas pendentes viram CANCELADA e,
 * quando já existe um pagamento criado no gateway e ainda não capturado
 * (Pix/boleto aguardando), tenta cancelar lá também.
 *
 * Falha no gateway não impede o cancelamento local — a fatura precisa parar de
 * ser cobrada de qualquer forma —, mas fica registrada na trilha para alguém
 * conferir no painel do provedor.
 */
async function cancelBillingForContract(
  contractId: string,
  space: SpaceId,
  userId?: string,
): Promise<{ cancelled: number; paid: number }> {
  const invoices = await prisma.invoice.findMany({
    where: { contractId, deletedAt: null },
    select: { id: true, status: true, description: true, paymentId: true },
  });

  let cancelled = 0;
  const paid = invoices.filter((i) => i.status === "PAID");

  for (const invoice of invoices) {
    if (invoice.status !== "PENDING") continue;
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { status: "CANCELLED" },
    });
    cancelled++;
    await cancelGatewayPaymentForInvoice(invoice.id, space, contractId, userId);
  }

  for (const invoice of paid) {
    // Não estorna nada sozinho: só deixa o rastro para tratamento
    // administrativo, como manda a regra do fluxo.
    await logCommercialEvent({
      space,
      type: "billing.cancel_failed",
      message: `Cobrança "${invoice.description}" já estava PAGA quando o contrato foi cancelado — estorno exige tratamento administrativo manual.`,
      contractId,
      invoiceId: invoice.id,
      userId,
    });
  }

  return { cancelled, paid: paid.length };
}

/**
 * Cancela no gateway o pagamento pendente de uma fatura, quando houver.
 * `cancelPayment` só serve para pagamento ainda NÃO capturado (Pix/boleto
 * aguardando) — pagamento aprovado é reembolso, operação diferente, que não
 * fazemos automaticamente.
 */
async function cancelGatewayPaymentForInvoice(
  invoiceId: string,
  space: SpaceId,
  contractId: string,
  userId?: string,
): Promise<void> {
  // A regra mora em `pagamentos/cancel-invoice-payment` (extraída no 4C.2 para
  // o ciclo de vida reaproveitar): nunca lança e nunca mexe na fatura.
  await cancelPendingGatewayPaymentForInvoice({
    invoiceId,
    space,
    contractId,
    userId,
  });
}

/**
 * Client Activation (Fase 9-PR2): assinatura do contrato recorrente promove o
 * Client de pré-conversão pra Ativo. Não reaproveita a idempotência de
 * `activateClientFromContract` (baseada em existência de Task — outra
 * preocupação) nem `applyWonTransitionSideEffects` (isso é sobre Deal Ganho,
 * não sobre contrato assinado) — idempotência própria via `updateMany`
 * condicional, mesmo idioma de `crm/wonTransition.ts`.
 *
 * `LEAD`/`NEGOTIATION` são os únicos status comerciais de pré-conversão hoje
 * (auditado: `ClientStatus` tem `LEAD | NEGOTIATION | ACTIVE | PAUSED |
 * CANCELLED`, e `NEGOTIATION` é setável manualmente pelo operador via
 * `ClienteForm`/`updateClient` — não é um estado morto). `PAUSED`/`CANCELLED`
 * NUNCA são reativados automaticamente por uma assinatura: ficam de fora do
 * `where` de propósito, então a chamada vira no-op silencioso pra eles.
 */
export async function promoteClientOnContractSignature(
  contract: ContractDTO,
  spaceOverride?: SpaceId,
): Promise<void> {
  const space =
    spaceOverride ?? (isSpaceId(contract.space) ? contract.space : "marketing");
  // tenantId/space escopam a atualização (revisão pós-#246, mesmo princípio
  // de wonTransition.ts) — nunca confia só no id: Client.clientId aqui vem de
  // Contract.clientId, campo próprio sem @relation formal nesta direção;
  // nunca ativa um Client de outro tenant/space.
  const result = await prisma.client.updateMany({
    where: {
      id: contract.clientId,
      tenantId: contract.tenantId,
      space,
      status: { in: ["LEAD", "NEGOTIATION"] },
    },
    data: { status: "ACTIVE" },
  });
  if (result.count > 0) {
    // metadata.kickoffRequired/kickoffVersion (PR11): marcador NÃO sensível
    // que a reconciliação (comercial/reconciliacao.ts) usa pra saber quais
    // eventos de ativação precisam de um Kickoff — eventos antigos (sem o
    // marcador) são ignorados de propósito, nunca reparados retroativamente
    // por adivinhação de corte de data.
    // tenantId explícito (correção pós-#294, item 8): o aceite público
    // (assinatura via link, sem sessão) não pode depender de
    // `logCommercialEvent` resolver `getCurrentTenantId()` sozinho — o
    // Contract já tem o tenant autoritativo em mãos.
    await logCommercialEvent({
      tenantId: contract.tenantId,
      space,
      type: "contract.client_activated",
      message: "Cliente alterado para Ativo (contrato assinado).",
      proposalId: contract.proposalId,
      contractId: contract.id,
      metadata: { kickoffRequired: true, kickoffVersion: 1 },
    });

    // Kickoff (PR11): efeito pós-ativação, best-effort — nunca desfaz o
    // Client já ACTIVE se falhar (try/catch próprio, separado do bloco que
    // chama esta função em signContractByShareToken). Deal derivado só
    // via Contract.proposalId → Proposal.dealId (nunca "o último Deal do
    // Client"), revalidado no MESMO tenant/space antes de confiar nele —
    // mesmo princípio de advanceDealAfterInitialChargeSettled.
    try {
      let dealId: string | null = null;
      if (contract.proposalId) {
        const proposal = await prisma.proposal.findFirst({
          where: {
            id: contract.proposalId,
            tenantId: contract.tenantId,
            space,
            deletedAt: null,
          },
          select: { dealId: true },
        });
        if (proposal?.dealId) {
          const deal = await prisma.deal.findFirst({
            where: {
              id: proposal.dealId,
              tenantId: contract.tenantId,
              space,
              deletedAt: null,
            },
            select: { id: true },
          });
          dealId = deal?.id ?? null;
        }
      }
      await ensureKickoffTask({
        tenantId: contract.tenantId,
        space,
        clientId: contract.clientId,
        dealId,
        origin: {
          kind: "contract",
          contractId: contract.id,
          proposalId: contract.proposalId,
        },
      });
    } catch (err) {
      try {
        await logCritical({
          scope: "clientes",
          action: "kickoff-task",
          error: err,
          message: `Cliente ${contract.clientId} ativado, mas a criação da Task de Kickoff falhou.`,
          tenantId: contract.tenantId,
          space,
          metadata: { clientId: contract.clientId, contractId: contract.id },
        });
      } catch {
        // logCritical nunca propaga.
      }
    }

    // Boas-vindas (Etapa 11B): best-effort após ativação real — nunca desfaz ACTIVE.
    await ensureClientWelcomeEmail({
      tenantId: contract.tenantId,
      space,
      clientId: contract.clientId,
      contractId: contract.id,
      proposalId: contract.proposalId,
    });
  }
}

/**
 * Ativação automática (§17-19): resolve os serviços da proposta de origem
 * (serviço direto + serviços dos combos, mesmo padrão de resolveServiceIds
 * usado na composição de cláusulas), cria um ContractedService por serviço
 * (idempotente) e gera as Tasks a partir dos ActivityTemplate de cada
 * serviço. Idempotente no nível do contrato inteiro: se já existe QUALQUER
 * Task OPERACIONAL (gerada por `ActivityTemplate`) com este `contractId`,
 * não reprocessa (mesmo princípio de syncProposalInvoice em
 * propostas/repository.ts).
 *
 * Correção pós-#294 (item 1, P1): a Task de Kickoff (PR11,
 * `ensureKickoffTask`, `type: "MEETING"`) também carrega `contractId` como
 * origem/rastreabilidade — mas ela NÃO é prova de que a ativação
 * operacional (`ContractedService` + Tasks do `ActivityTemplate`) já
 * aconteceu. `ActivityTemplate` sempre gera Task com `type` default
 * (`TASK`), nunca `MEETING` — por isso o guard exclui `type: "MEETING"`
 * explicitamente, em vez de continuar tratando "existe qualquer Task com
 * este contractId" como prova de ativação completa.
 */
export async function activateClientFromContract(
  contract: ContractDTO,
  spaceOverride?: SpaceId,
): Promise<void> {
  const space: SpaceId =
    spaceOverride ?? (isSpaceId(contract.space) ? contract.space : "marketing");

  // D4 (FIX.12): serviço que depende de cobrança inicial (setup/entrada) só
  // nasce/ativa depois do pagamento. Antes de pago, retorna sem criar nada; o
  // pagamento (afterInvoiceSettled) chama esta função de novo.
  if (
    contract.proposalId &&
    !(await initialSetupChargeSatisfied({
      id: contract.proposalId,
      tenantId: contract.tenantId,
      space,
    }))
  ) {
    return;
  }

  // Lock por contrato (mesmo idioma de `activateServicesForPaidProposal`):
  // webhook × polling × assinatura não duplicam tarefas nem serviços. O
  // ContractedService também tem índice único no banco.
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`contract-service-activation:${contract.tenantId}:${space}:${contract.id}`})::bigint)`;

      const alreadyActivated = await tx.task.findFirst({
        where: {
          contractId: contract.id,
          tenantId: contract.tenantId,
          type: { not: "MEETING" },
          deletedAt: null,
        },
        select: { id: true },
      });
      if (alreadyActivated) return;

      if (!contract.proposalId) return;
      const proposal = await getProposal(contract.proposalId, spaceOverride);
      if (!proposal) return;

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
    },
    { timeout: 30_000 },
  );
}

/**
 * Origem de uma ativação — o mesmo motor de tarefas serve para os dois
 * caminhos: contrato assinado (recorrente/híbrido) e cobrança avulsa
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
        // PR12: execução real pós-venda de um serviço vendido — sempre
        // operacional. `contractId`, quando presente, já forçaria isso
        // server-side (ver `resolveEffectiveWorkContext`), mas o caminho
        // avulso (proposta paga sem contrato) só tem `proposalId` — por
        // isso o valor precisa vir explícito aqui, nunca inferido de
        // `proposalId` sozinho (auditoria PR12 §4: proposalId também
        // aparece em follow-ups comerciais pré-venda).
        workContext: "CLIENT_OPERATIONAL",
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
 * Lock advisory dedicado (hotfix pós-#281, P1 "A") — `activateServices
 * ForPaidProposal` fazia `Task.findFirst` (checagem de "já ativado?") e só
 * DEPOIS criava `ContractedService`/`Task`, sem nenhuma exclusão mútua.
 * Duas chamadas concorrentes (webhook × replay do MESMO Payment perdendo
 * a corrida do claim, ou webhook × baixa manual reparando o mesmo gate)
 * podiam ambas ver "nenhuma Task ainda" antes de qualquer uma criar,
 * duplicando `ContractedService` e o conjunto inteiro de `Task` da
 * proposta. Key própria, isolada — auditado (ver comentário na função
 * abaixo): nenhuma função chamada por `activateServicesForPaidProposal`
 * (via `activateOneService`) adquire NENHUM outro advisory lock nos
 * caminhos realmente exercitados aqui (`createTask`/`updateTask` só
 * travam em transição de status ou com `projectPlanId`, nenhum dos dois
 * casos se aplica) — este lock roda ISOLADO, nunca combinado com
 * `proposal-current`/`proposal-send`/`contract-create`/
 * `crm-stage-transition` na mesma transação.
 */
async function acquireProposalServiceActivationLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  proposalId: string,
): Promise<void> {
  const key = `proposal-service-activation:${tenantId}:${space}:${proposalId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * Libera os serviços de uma proposta AVULSA (sem recorrência) quando a
 * cobrança inicial é paga (mesmo vencida) — mesmo motor de tarefas do
 * contrato, mas chaveado por proposta (não há contrato neste caminho).
 * Idempotente: se já existe QUALQUER Task desta proposta, não reprocessa.
 * `startDate` = data do pagamento (o relógio das atividades começa quando o
 * serviço é efetivamente liberado). Silencioso: chamado do webhook de
 * pagamento, nunca pode derrubar a baixa da fatura.
 *
 * Hotfix pós-#281: TODA a decisão (reler estado, carregar a Proposal,
 * resolver serviços, criar `ContractedService`/`Task`) roda dentro de UMA
 * transação interativa que segura `acquireProposalServiceActivationLock`
 * como 1ª instrução — só libera no fim (commit/rollback), serializando
 * qualquer 2ª chamada concorrente pra MESMA proposta.
 *
 * Nota de arquitetura importante: `getProposal`/`resolveServiceIds`/
 * `activateOneService` (e tudo que ela chama — `createContractedService`,
 * `listActivityTemplates`, `createTask`, `updateTask`) continuam usando o
 * client GLOBAL `prisma`, nunca o `tx` daqui — cada um abre sua própria
 * conexão/transação interna. Isso é intencional e seguro: o `tx` externo
 * só precisa continuar ABERTO (segurando a lock) enquanto esses awaits
 * terminam, pra uma 2ª chamada concorrente bloquear no
 * `pg_advisory_xact_lock` até esta transação inteira commitar — nunca
 * precisa ser a MESMA conexão. O custo real é manter uma conexão do pool
 * ociosa (só segurando a lock) durante todo o trabalho — aceitável na
 * escala deste app, mesmo padrão já usado por `withProposalInvoiceLock`
 * (propostas/repository.ts). Timeout generoso (30s) porque o trabalho
 * pode envolver várias Tasks/dependências em sequência, bem acima do
 * timeout padrão (5s) de uma transação interativa do Prisma.
 */
export async function activateServicesForPaidProposal(
  proposalId: string,
  space: SpaceId,
  paidAt: Date,
): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      await acquireProposalServiceActivationLock(
        tx,
        TENANT_ID,
        space,
        proposalId,
      );

      // Correção pós-#294 (item 1, P1): exclui `type: "MEETING"` do guard —
      // a Task de Kickoff (PR11, `ensureKickoffTask`) também carrega
      // `proposalId` como origem/rastreabilidade, mas não é prova de que a
      // liberação operacional (`ContractedService` + Tasks do
      // `ActivityTemplate`, sempre `type` default `TASK`) já aconteceu.
      const alreadyActivated = await tx.task.findFirst({
        where: {
          proposalId,
          tenantId: TENANT_ID,
          space,
          type: { not: "MEETING" },
          deletedAt: null,
        },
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
    },
    { timeout: 30_000 },
  );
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

/**
 * Depois de paga a cobrança inicial (setup/entrada) de uma proposta
 * recorrente/híbrida: ativa o contrato JÁ ASSINADO (ContractedService, tarefas,
 * onboarding). Sem contrato assinado não faz nada (a assinatura ativa quando
 * chegar, se a cobrança já estiver paga). Idempotente — a ativação guarda por
 * lock, por tarefa existente e por índice único; webhook × polling × baixa
 * manual resultam em UMA ativação.
 */
export async function activateSignedContractAfterInitialCharge(
  proposalId: string,
  tenantId: string,
  space: SpaceId,
): Promise<void> {
  const row = await prisma.contract.findFirst({
    where: {
      tenantId,
      space,
      proposalId,
      status: "SIGNED",
      deletedAt: null,
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (!row) return;
  const contract = await getContract(row.id, space);
  if (!contract) return;
  await activateClientFromContract(contract, space);
}
