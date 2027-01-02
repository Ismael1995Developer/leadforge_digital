/**
 * Repositório do módulo Financeiro — contas a receber/pagar + KPIs.
 * Escopado pelo espaço ativo; soft delete; "em atraso" derivado.
 */

import { prisma } from "@backend/lib/prisma";
import { randomUUID } from "crypto";
import type { Invoice, Prisma } from "@prisma/client";
import {
  NotFoundError,
  BadRequestError,
  ConflictError,
} from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  addMonths,
  monthsForCadence,
  nextRecurringDueDate,
} from "@backend/lib/shared/recurrence";
import { reevaluateClientBillingBlock } from "@backend/lib/clientes/blocking";
import { assertContractBillable } from "@backend/lib/cobranca/gate";
import { recalculateAllPrices } from "@backend/lib/precifica/versioning";
import { systemPricingTenantId } from "@backend/lib/precifica/tenant";
import type { InvoiceDTO, InvoiceListFilters, FinanceScope } from "./types";
// Reexportado: os chamadores do repositório montam o escopo junto com a
// chamada, e não devem precisar saber que o tipo nasce em types.ts.
export type { FinanceScope } from "./types";
import type {
  InvoiceCreateInput,
  InvoiceUpdateInput,
  PayInvoiceInput,
} from "./validation";
import { systemFinanceTenantId } from "./tenant";
import { applySensitiveScope, isSensitiveInvoice } from "./sensitive";
import { monthIndex, planNextOccurrence } from "./recurrence-coverage";
import {
  endFromOccurrences,
  NO_END,
  occurrencePosition,
  type SeriesEnd,
} from "./recurrence-end";
import { dueDateRangeFilter } from "./stats";
import {
  assertBillingRunInvoiceEditable,
  assertBillingRunInvoiceRemovable,
} from "./billing-run-invoice";
import {
  assertLifecycleSeriesEditable,
  assertLifecycleSeriesPostponable,
  assertLifecycleSeriesRemovable,
} from "./lifecycle-series-invoice";
import {
  applyPayment,
  HALF_CENT,
  isPartial,
  paymentFieldsError,
  remainingOf,
} from "./payment";

const PAYMENT_STALE =
  "Outro pagamento foi registrado neste lançamento agora há pouco (ou este já entrou) — atualize a página e confira o saldo.";
import { startOfDay as startOfToday } from "@backend/lib/shared/dates";
import { logError, logInfo, logWarn } from "@backend/lib/observability/logger";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { diffFields, type AuditChange } from "@backend/lib/auditoria/events";
import { pageArgs, type Paginated } from "@backend/lib/shared/pagination";

/** Quem fez a ação — sempre resolvido da sessão (ou da chave) pelo chamador. */
export interface FinanceActor {
  id: string | null;
  name?: string | null;
}

/**
 * Trilha de um lançamento. Nunca valor nem descrição: a trilha é lida por
 * administradores que podem não ver remuneração, e o valor de um salário
 * vazaria por aqui.
 */
async function auditInvoice(
  inv: { id: string; tenantId: string; space: string },
  type:
    | "INVOICE_CREATED"
    | "INVOICE_UPDATED"
    | "INVOICE_PAID"
    | "INVOICE_CANCELLED"
    | "INVOICE_DELETED",
  actor: FinanceActor | undefined,
  changes: AuditChange[],
): Promise<void> {
  await recordActivity({
    tenantId: inv.tenantId,
    userId: actor?.id ?? null,
    actorName: actor?.name ?? null,
    space: inv.space,
    type,
    module: "financeiro",
    entity: "Invoice",
    entityId: inv.id,
    changes,
  });
}

/** Comparável de um lançamento para a trilha: datas como dia, sem valor. */
function auditFacts(i: InvoiceDTO): Record<string, unknown> {
  return {
    type: i.type,
    status: i.status,
    dueDate: i.dueDate.slice(0, 10),
    paidAt: i.paidAt ? i.paidAt.slice(0, 10) : null,
    paymentMethod: i.paymentMethod,
    lineType: i.lineType,
    recurring: i.recurring,
    recurrenceEndDate: i.recurrenceEndDate?.slice(0, 10) ?? null,
    recurrenceMaxOccurrences: i.recurrenceMaxOccurrences,
    clientId: i.clientId,
  };
}

/**
 * O que a edição mudou, para a trilha. Campos da allowlist com antes e
 * depois; valor, valor pago e descrição só como "alterado" — o quê mudou
 * fica registrado, o conteúdo não.
 */
function invoiceEditChanges(before: InvoiceDTO, after: InvoiceDTO) {
  const changes = diffFields("Invoice", auditFacts(before), auditFacts(after));
  const marca = (field: string, mudou: boolean) =>
    mudou ? [{ field, from: null, to: "alterado" }] : [];
  return [
    ...changes,
    ...marca("amount", before.amount !== after.amount),
    ...marca("paidAmount", before.paidAmount !== after.paidAmount),
    ...marca("description", before.description !== after.description),
  ];
}

/**
 * Trilha do lançamento criado pela tela ou pela chave de agente — em nome de
 * quem fez. As origens automáticas (proposta, contrato, recorrência, folha)
 * chamam `createInvoice` direto e não passam por aqui.
 */
export async function recordInvoiceCreated(
  invoice: InvoiceDTO,
  actor: FinanceActor,
): Promise<void> {
  await auditInvoice(
    invoice,
    "INVOICE_CREATED",
    actor,
    diffFields("Invoice", {}, auditFacts(invoice)),
  );
}

// ---------------------------------------------------------------------------
// Sincronização com o Precifica: as despesas recorrentes da EMPRESA (PAYABLE,
// sem cliente) formam o custo operacional/hora do espaço. Sempre que uma
// delas muda de verdade (criada, valor/vencimento editado, cancelada,
// excluída), os preços do catálogo do espaço são recalculados na hora —
// mesmo mecanismo do cron mensal, com versão no histórico só quando o preço
// realmente muda. Marcar como pago NÃO dispara (não altera a soma anual).
// ---------------------------------------------------------------------------

/** A fatura entra no custo operacional do Precifica? */
function affectsOperationalCost(inv: {
  type: string;
  recurring: boolean;
  clientId: string | null;
}): boolean {
  return inv.type === "PAYABLE" && inv.recurring && !inv.clientId;
}

/**
 * Recalcula o catálogo do espaço da fatura. Silencioso de propósito: falha
 * no recálculo não pode quebrar o lançamento financeiro (o cron mensal e o
 * próximo save de parâmetros cobrem).
 */
async function recalcPricesForSpace(space: string): Promise<void> {
  try {
    // Este caminho roda também pelo cron de recorrentes, sem sessão.
    await recalculateAllPrices(space, systemPricingTenantId());
  } catch (err) {
    console.error(
      "[financeiro] Falha ao recalcular preços após mudança de despesa:",
      err,
    );
    try {
      await logWarn({
        scope: "financeiro",
        action: "price-recalculation",
        error: err,
        message: "Falha ao recalcular preços após mudança de despesa.",
        space,
      });
    } catch {
      // logWarn não deveria lançar — se lançar, não pode propagar (esta
      // função é best-effort, mesma regra do catch acima).
    }
  }
}

type InvoiceWithClient = Invoice & {
  client?: { companyName: string; billingBlocked?: boolean } | null;
};

function startOfNextMonth(): Date {
  const d = startOfToday();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  return d;
}

/** `postponeInvoice` sempre empurra 1 mês, independente da cadência. */
function addOneMonth(date: Date): Date {
  return addMonths(date, 1);
}

export function toInvoiceDTO(i: InvoiceWithClient): InvoiceDTO {
  const amount = Number(i.amount);
  const paidAmount = i.paidAmount == null ? null : Number(i.paidAmount);
  const payment = { status: i.status, amount, paidAmount };
  return {
    ...i,
    amount,
    paidAmount,
    dueDate: i.dueDate.toISOString(),
    paidAt: i.paidAt ? i.paidAt.toISOString() : null,
    cancelledAt: i.cancelledAt ? i.cancelledAt.toISOString() : null,
    chargeSentAt: i.chargeSentAt ? i.chargeSentAt.toISOString() : null,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
    deletedAt: i.deletedAt ? i.deletedAt.toISOString() : null,
    recurrenceEndDate: i.recurrenceEndDate
      ? i.recurrenceEndDate.toISOString()
      : null,
    overdue: i.status === "PENDING" && i.dueDate < startOfToday(),
    partial: isPartial(payment),
    remainingAmount: remainingOf(payment),
    clientName: i.client?.companyName ?? null,
    clientBillingBlocked: i.client?.billingBlocked ?? false,
  };
}

function toPrismaData(input: InvoiceCreateInput | InvoiceUpdateInput) {
  // O fim da série não vai direto ao banco: `createInvoice` e `updateInvoice`
  // o resolvem (parcelas viram data).
  const { dueDate, paidAt, ...rest } = input;
  delete rest.recurrenceEndDate;
  delete rest.recurrenceMaxOccurrences;
  return {
    ...rest,
    ...(dueDate !== undefined ? { dueDate: new Date(dueDate) } : {}),
    ...(paidAt !== undefined
      ? { paidAt: paidAt ? new Date(paidAt) : null }
      : {}),
  };
}

const includeClient = {
  client: { select: { companyName: true, billingBlocked: true } },
} satisfies Prisma.InvoiceInclude;

/**
 * Lançamentos do espaço ativo.
 *
 * Sem `canSeeSensitive`, remuneração é cortada NO BANCO — filtrar depois, em
 * memória, deixaria o total e a contagem denunciarem a folha pela diferença.
 */
async function invoiceListWhere(
  filters: InvoiceListFilters,
  scope: FinanceScope,
): Promise<Prisma.InvoiceWhereInput> {
  const space = await getActiveSpaceId();
  const { tenantId } = scope;
  const where: Prisma.InvoiceWhereInput = {
    tenantId,
    space,
    deletedAt: null,
  };
  if (filters.type) where.type = filters.type;
  if (filters.status) where.status = filters.status;
  if (filters.category) where.category = filters.category;
  if (filters.overdueOnly) {
    where.status = "PENDING";
    where.dueDate = { lt: startOfToday() };
  }
  if (filters.q) {
    where.description = { contains: filters.q.trim(), mode: "insensitive" };
  }
  if (filters.month || filters.year) {
    // AND, não espalhar: o filtro de atraso já ocupa `dueDate`.
    where.AND = [await dueDateRangeFilter(where, filters.month, filters.year)];
  }
  return applySensitiveScope(where, scope.canSeeSensitive);
}

export async function listInvoices(
  filters: InvoiceListFilters = {},
  scope: FinanceScope,
): Promise<InvoiceDTO[]> {
  const rows = await prisma.invoice.findMany({
    where: await invoiceListWhere(filters, scope),
    orderBy: { dueDate: "asc" },
    include: includeClient,
  });
  return rows.map(toInvoiceDTO);
}

/**
 * Mesma lista, paginada (Feature-045.4/045.5: padrão 20, teto 100). A lista
 * principal do Financeiro usa esta; `listInvoices` continua inteira para quem
 * já filtra um recorte fechado (gastos do mês) e para as chaves de API.
 */
export async function listInvoicesPage(
  filters: InvoiceListFilters,
  scope: FinanceScope,
  paging: { page?: unknown; pageSize?: unknown },
): Promise<Paginated<InvoiceDTO>> {
  const where = await invoiceListWhere(filters, scope);
  const { page, pageSize, skip, take } = pageArgs(paging.page, paging.pageSize);
  const [rows, total] = await Promise.all([
    prisma.invoice.findMany({
      where,
      orderBy: { dueDate: "asc" },
      include: includeClient,
      skip,
      take,
    }),
    prisma.invoice.count({ where }),
  ]);
  return { items: rows.map(toInvoiceDTO), total, page, pageSize };
}

/**
 * Um lançamento pelo id.
 *
 * Sem permissão para remuneração, um lançamento sensível responde como
 * INEXISTENTE em vez de "proibido": um 403 já contaria que existe folha
 * naquele id. É a defesa contra varredura de ids.
 */
export async function getInvoice(
  id: string,
  scope: FinanceScope,
): Promise<InvoiceDTO | null> {
  const space = await getActiveSpaceId();
  const i = await prisma.invoice.findFirst({
    where: { id, tenantId: scope.tenantId, space, deletedAt: null },
    include: includeClient,
  });
  if (!i) return null;
  if (!scope.canSeeSensitive && isSensitiveInvoice(i)) return null;
  return toInvoiceDTO(i);
}

/** Fim informado na criação. A semente é a 1ª parcela. */
function endOnCreation(
  input: Pick<
    InvoiceCreateInput,
    | "dueDate"
    | "recurrenceCadence"
    | "recurrenceEndDate"
    | "recurrenceMaxOccurrences"
  >,
): SeriesEnd {
  const due = new Date(input.dueDate);
  const max = input.recurrenceMaxOccurrences ?? null;
  if (max !== null) {
    return {
      recurrenceEndDate: endFromOccurrences({
        due,
        position: 1,
        cadence: input.recurrenceCadence,
        max,
      }),
      recurrenceMaxOccurrences: max,
    };
  }
  if (!input.recurrenceEndDate) return NO_END;
  const end = new Date(input.recurrenceEndDate);
  if (end < due) throw new BadRequestError(END_BEFORE_START);
  return { recurrenceEndDate: end, recurrenceMaxOccurrences: null };
}

const END_BEFORE_START =
  "O fim da série não pode ser antes do primeiro vencimento.";

/**
 * O fim que a edição pede para a série, ou `undefined` se ela não o muda.
 * Parcelas contam desde a primeira ocorrência (mesmo excluída ou cancelada), e
 * mudar a cadência refaz a conta das que faltam.
 */
async function endOnUpdate(
  tx: Prisma.TransactionClient,
  existing: InvoiceDTO,
  fields: Omit<InvoiceUpdateInput, "cancelReason">,
): Promise<SeriesEnd | undefined> {
  const recurring = fields.recurring ?? existing.recurring;
  const current = existing.recurrenceMaxOccurrences;
  const cadence = fields.recurrenceCadence ?? existing.recurrenceCadence;
  const cadenceChanged = cadence !== existing.recurrenceCadence;
  const { recurrenceEndDate: date, recurrenceMaxOccurrences: max } = fields;
  if (!recurring) {
    if (date || max) {
      throw new BadRequestError(
        "O fim da série só vale para cobrança recorrente.",
      );
    }
    return existing.recurrenceEndDate ? NO_END : undefined;
  }
  // Sem série ainda, a própria ocorrência é a 1ª, já no vencimento editado.
  const due = new Date(
    existing.recurringGroupId
      ? existing.dueDate
      : (fields.dueDate ?? existing.dueDate),
  );
  const first = await seriesFirstDue(tx, existing, due);
  if (date) {
    if (current === null && date === existing.recurrenceEndDate?.slice(0, 10)) {
      return undefined;
    }
    const end = new Date(date);
    if (end < first) throw new BadRequestError(END_BEFORE_START);
    return { recurrenceEndDate: end, recurrenceMaxOccurrences: null };
  }
  // `null` tira o fim; `max: null` sozinho não apaga um fim por data.
  if (date === null && !max) {
    return existing.recurrenceEndDate ? NO_END : undefined;
  }
  if (max === null) return current !== null ? NO_END : undefined;
  const wanted = max ?? (cadenceChanged ? current : null);
  if (wanted === null || (wanted === current && !cadenceChanged)) {
    return undefined;
  }
  return {
    recurrenceEndDate: endFromOccurrences({
      due,
      position: occurrencePosition(first, due, existing.recurrenceCadence),
      cadence,
      max: wanted,
    }),
    recurrenceMaxOccurrences: wanted,
  };
}

/** Vencimento da primeira ocorrência da série pelo calendário. */
async function seriesFirstDue(
  tx: Prisma.TransactionClient,
  inv: Pick<Invoice, "tenantId" | "space" | "recurringGroupId">,
  own: Date,
): Promise<Date> {
  if (!inv.recurringGroupId) return own;
  const first = await tx.invoice.findFirst({
    where: {
      tenantId: inv.tenantId,
      space: inv.space,
      recurringGroupId: inv.recurringGroupId,
    },
    orderBy: { dueDate: "asc" },
    select: { dueDate: true },
  });
  return first?.dueDate ?? own;
}

/** Uma geração ou mudança de fim por série de cada vez (Bug-051). */
async function lockSeries(
  tx: Prisma.TransactionClient,
  inv: { id: string; recurringGroupId: string | null },
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice-series:${inv.recurringGroupId ?? inv.id}`})::bigint)`;
}

export async function createInvoice(
  input: InvoiceCreateInput &
    Partial<
      Pick<
        Invoice,
        | "toolId"
        | "proposalId"
        | "userSpaceRoleId"
        | "contractId"
        | "isInitialCharge"
        | "billingRunId"
      >
    >,
  userId?: string,
  spaceOverride?: SpaceId,
  // Tenant de destino da gravação. O painel passa o tenant que o guard já
  // conferiu; contratos, propostas, vínculos e ferramentas ainda não sabem o
  // tenant do registro-pai e caem no padrão declarado — assunção de instalação
  // única que continua de pé aqui, e que este hotfix documenta em vez de
  // fingir ter resolvido.
  tenantOverride?: string,
): Promise<InvoiceDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  // Ponto de entrada único da cobrança: uma fatura ligada a um contrato só
  // pode nascer depois da assinatura. Vale pra qualquer origem (aceite de
  // proposta, renovação, lançamento manual do painel) — ver lib/cobranca/gate.
  await assertContractBillable(input.contractId ?? null);
  const data = toPrismaData(input) as Prisma.InvoiceUncheckedCreateInput;
  const end = input.recurring ? endOnCreation(input) : NO_END;
  const i = await prisma.invoice.create({
    data: {
      ...data,
      ...end,
      tenantId: tenantOverride ?? systemFinanceTenantId(),
      space,
      createdById: userId ?? null,
      // Semente de uma série recorrente: atribui o id da série agora, uma
      // única vez — cada ocorrência futura (spawnNextOccurrence) herda esse
      // mesmo valor. Sem isso não há como saber, depois, quais linhas são a
      // mesma despesa/receita recorrente (ver computeCostPerHour).
      ...(data.recurring ? { recurringGroupId: randomUUID() } : {}),
    },
    include: includeClient,
  });

  let spawnedCount = 0;
  if (i.recurring) {
    try {
      // Propostas: front-load de 1 ano cheio a partir do aceite (cadência
      // pode ser trimestral/semestral/anual). Ferramentas/demais recorrentes:
      // materializa só até 31/dez do ano do vencimento, como já era.
      spawnedCount = i.proposalId
        ? await materializeProposalYear(i, userId)
        : await materializeFromCreation(i, userId);
    } catch (err) {
      // A linha semente já existe e é válida sozinha; o botão "Gerar
      // recorrentes"/cron (idempotente) cobre o que faltar. Não falha a
      // criação por causa disso.
      console.error(
        "[financeiro] Falha ao materializar ano do lançamento recorrente:",
        err,
      );
      try {
        await logWarn({
          scope: "financeiro",
          action: "recurring-materialization",
          error: err,
          message: `Falha ao materializar o restante da série a partir da fatura-semente ${i.id}.`,
          space: i.space,
          metadata: {
            invoiceId: i.id,
            recurringGroupId: i.recurringGroupId ?? undefined,
            year: i.dueDate.getUTCFullYear(),
          },
        });
      } catch {
        // logWarn não deveria lançar — se lançar, não pode propagar (o
        // retry natural via "Gerar recorrentes"/cron já cobre o resto).
      }
    }
  }

  // Despesa nova da empresa muda o custo/hora → sincroniza o catálogo.
  if (affectsOperationalCost(i)) await recalcPricesForSpace(i.space);

  return toInvoiceDTO({
    ...i,
    recurringSpawned: i.recurringSpawned || spawnedCount > 0,
  });
}

/** A edição mexeria em dinheiro ou em data de um lançamento? */
function changesMoneyFacts(
  existing: InvoiceDTO,
  fields: Omit<InvoiceUpdateInput, "cancelReason">,
): boolean {
  const cents = (v: number) => Math.round(v * 100);
  return (
    (fields.amount !== undefined &&
      cents(fields.amount) !== cents(existing.amount)) ||
    (fields.type !== undefined && fields.type !== existing.type) ||
    (fields.dueDate !== undefined &&
      fields.dueDate !== existing.dueDate.slice(0, 10)) ||
    (fields.clientId !== undefined && fields.clientId !== existing.clientId) ||
    (fields.recurring !== undefined &&
      fields.recurring !== existing.recurring) ||
    (fields.recurrenceCadence !== undefined &&
      fields.recurrenceCadence !== existing.recurrenceCadence) ||
    (fields.recurrenceEndDate !== undefined &&
      fields.recurrenceEndDate !==
        (existing.recurrenceEndDate?.slice(0, 10) ?? null)) ||
    (fields.recurrenceMaxOccurrences !== undefined &&
      fields.recurrenceMaxOccurrences !== existing.recurrenceMaxOccurrences) ||
    fields.paidAt !== undefined ||
    fields.paidAmount !== undefined ||
    fields.paymentMethod !== undefined
  );
}

export async function updateInvoice(
  id: string,
  input: InvoiceUpdateInput,
  scope: FinanceScope,
  /** Quem edita — grava autoria do cancelamento e entra na trilha. */
  actor?: FinanceActor,
): Promise<InvoiceDTO> {
  // `getInvoice` devolve null para remuneração sem permissão — então editar
  // salário conhecendo o id vira "não encontrado", não uma edição silenciosa.
  const existing = await getInvoice(id, scope);
  if (!existing) throw new NotFoundError("Lançamento não encontrado");
  assertBillingRunInvoiceEditable(existing, input);

  const { cancelReason, ...fields } = input;
  assertLifecycleSeriesEditable(existing, fields);
  await assertBoltenReconciledInvoiceEditable(existing, fields);
  const nextStatus = fields.status ?? existing.status;
  // Cancelamento é lógico e definitivo: reabrir apagaria quem cancelou e por
  // quê, que é justamente o histórico que ele preserva.
  if (existing.status === "CANCELLED" && nextStatus !== "CANCELLED") {
    throw new BadRequestError(
      "Lançamento cancelado não é reaberto — o cancelamento fica no histórico. Se precisar, crie um lançamento novo.",
    );
  }
  // ...e preserva os valores: num cancelado só muda o que é anotação
  // (descrição, categoria, tipo de linha, observações).
  if (existing.status === "CANCELLED" && changesMoneyFacts(existing, fields)) {
    throw new BadRequestError(
      "Lançamento cancelado não muda valor, tipo, cliente, vencimento, recorrência nem pagamento — o cancelamento preserva o que estava lá.",
    );
  }
  const cancelling =
    nextStatus === "CANCELLED" && existing.status !== "CANCELLED";
  if (cancelling && !cancelReason) {
    throw new BadRequestError("Informe o motivo do cancelamento.");
  }
  // Voltar um pago para pendente pela edição desfaz a baixa, como "adiar" —
  // sem isso ele ficaria pendente com o valor todo pago. Mandar `paidAmount`
  // junto é outra coisa: é registrar que só parte foi paga.
  const undoingPayment =
    existing.status === "PAID" &&
    nextStatus === "PENDING" &&
    fields.paidAmount === undefined;
  if (!cancelling) {
    const paymentError = paymentFieldsError({
      status: nextStatus,
      amount: fields.amount ?? existing.amount,
      paidAmount:
        fields.paidAmount !== undefined
          ? fields.paidAmount
          : undoingPayment
            ? null
            : existing.paidAmount,
    });
    if (paymentError) throw new BadRequestError(paymentError);
  }

  const data: Prisma.InvoiceUncheckedUpdateInput = {
    ...(toPrismaData(fields) as Prisma.InvoiceUncheckedUpdateInput),
    ...(undoingPayment
      ? { paidAt: null, paidAmount: null, paymentMethod: null }
      : {}),
    // Cancelar não mexe em valor, vencimento nem datas de pagamento: só
    // registra quem, quando e por quê.
    ...(cancelling
      ? {
          cancelledAt: new Date(),
          cancelledById: actor?.id ?? null,
          cancelReason,
        }
      : {}),
  };
  const touchesEnd =
    fields.recurring !== undefined ||
    fields.recurrenceCadence !== undefined ||
    fields.recurrenceEndDate !== undefined ||
    fields.recurrenceMaxOccurrences !== undefined;
  let occurrencesAfterEnd: number | undefined;
  const i = await prisma.$transaction(async (tx) => {
    let end: SeriesEnd | undefined;
    if (touchesEnd) {
      await lockSeries(tx, existing);
      end = await endOnUpdate(tx, existing, fields);
    }
    // Feature-080: o fim é da SÉRIE. Vai para todas as ocorrências, para a
    // cauda (de onde o motor continua) ter o mesmo valor. Desligar a
    // recorrência de uma ocorrência só mexe nela.
    if (end && existing.recurringGroupId && fields.recurring !== false) {
      const series = {
        tenantId: existing.tenantId,
        space: existing.space,
        recurringGroupId: existing.recurringGroupId,
        deletedAt: null,
      };
      await tx.invoice.updateMany({
        where: { ...series, status: { not: "CANCELLED" } },
        data: end,
      });
      // O que já existe depois do fim não é cancelado sozinho: quem edita
      // fica sabendo quantos são e decide.
      if (end.recurrenceEndDate) {
        occurrencesAfterEnd = await tx.invoice.count({
          where: {
            ...series,
            status: "PENDING",
            dueDate: { gt: end.recurrenceEndDate },
          },
        });
      }
    }
    return tx.invoice.update({
      where: { id },
      data: { ...data, ...end },
      include: includeClient,
    });
  });
  if (cancelling) {
    await auditInvoice(i, "INVOICE_CANCELLED", actor, [
      { field: "status", from: existing.status, to: "CANCELLED" },
    ]);
  } else {
    const changes = invoiceEditChanges(existing, toInvoiceDTO(i));
    if (changes.length) {
      await auditInvoice(i, "INVOICE_UPDATED", actor, changes);
    }
  }

  // Edição que muda o que compõe o custo (valor, vencimento, cancelamento,
  // virar/deixar de ser despesa da empresa) → sincroniza o catálogo. Compara
  // antes × depois para não recalcular em edição irrelevante — ex.: notas ou
  // marcar pago (PENDING↔PAID não altera a soma anual; só CANCELLED sai dela).
  const cancelledChanged =
    (i.status === "CANCELLED") !== (existing.status === "CANCELLED");
  const costRelevantChanged =
    Number(i.amount) !== existing.amount ||
    i.dueDate.toISOString() !== existing.dueDate ||
    cancelledChanged ||
    i.recurring !== existing.recurring ||
    i.clientId !== existing.clientId ||
    i.type !== existing.type;
  if (
    costRelevantChanged &&
    (affectsOperationalCost(existing) || affectsOperationalCost(i))
  ) {
    await recalcPricesForSpace(i.space);
  }

  return {
    ...toInvoiceDTO(i),
    ...(occurrencesAfterEnd ? { occurrencesAfterEnd } : {}),
  };
}

/**
 * Marca como pago MANUALMENTE (claim condicional PENDING → PAID).
 *
 * PR9B (settlement unificado webhook × manual): antes era um
 * `prisma.invoice.update({where:{id}})` incondicional — sobrescrevia
 * `paidAt` de uma Invoice já PAID, "rebaixava" reprocessamento silencioso,
 * e não tinha nenhuma proteção contra concorrência (2 baixas manuais
 * simultâneas, ou baixa manual correndo contra o webhook do gateway).
 * Agora usa o MESMO idioma de claim condicional do webhook
 * (`settleInvoiceFromApprovedPayment`, cobranca/repository.ts) — só quem
 * vence o `updateMany` (`status:"PENDING", paymentId:null, deletedAt:null`)
 * pode prosseguir; CANCELLED, deletada, de outro tenant/space, ou já PAGA
 * (pelo gateway OU por outra baixa manual) nunca são sobrescritas — falha
 * fechado com mensagem amigável.
 *
 * `userId` é sempre resolvido pelo CHAMADOR a partir da sessão (nunca vindo
 * do corpo da requisição) — é o ator persistido na trilha comercial.
 *
 * `afterInvoiceSettled` (mesma orquestração pós-pagamento do webhook:
 * financial gate, desbloqueio de inadimplência, liberação de serviço
 * avulso) é importada DINAMICAMENTE só pra evitar um ciclo de módulos:
 * `contratos/repository.ts` já importa `createInvoice` deste arquivo, e
 * `cobranca/repository.ts` importa de `contratos/repository.ts` — um
 * import estático de volta pra cá fecharia o ciclo. Como só é usada dentro
 * do corpo da função (nunca no topo do módulo), o import tardio é seguro.
 *
 * Registro de pagamento completo: `payment` traz data, valor DESTE pagamento
 * e forma (diálogo "Pago"). Valor que não cobre o saldo deixa o lançamento
 * PENDING com `paidAmount` acumulado ("Pendente · Parcial") — e só a
 * quitação dispara a trilha comercial e `afterInvoiceSettled`: desbloquear
 * cliente ou ganhar Deal com metade paga seria errado. Sem `payment`, quita
 * o saldo com data de agora, como o clique antigo.
 */
export async function markPaid(
  id: string,
  scope: FinanceScope,
  userId?: string,
  opts: { payment?: PayInvoiceInput; actorName?: string | null } = {},
): Promise<InvoiceDTO> {
  const existing = await getInvoice(id, scope);
  if (!existing) throw new NotFoundError("Lançamento não encontrado");

  const { tenantId } = scope;
  const payment = opts.payment ?? {};
  // Repetição (duplo envio, replay do agente): quem registra diz quanto viu
  // já pago; se o banco já tem outro valor, este pagamento já entrou — ou
  // outro entrou antes — e somar de novo seria cobrar duas vezes.
  if (
    existing.status === "PENDING" &&
    payment.expectedPaidAmount !== undefined &&
    Math.abs((existing.paidAmount ?? 0) - payment.expectedPaidAmount) >
      HALF_CENT
  ) {
    throw new ConflictError(PAYMENT_STALE);
  }
  const step = applyPayment(existing, payment.paidAmount);
  if (!step.ok) throw new BadRequestError(step.error);
  const paidAt = payment.paidAt ? new Date(payment.paidAt) : new Date();
  // Quitação pelo clique antigo (sem valor, sem parcial antes) mantém
  // `paidAmount` nulo = pago integral, como todo o histórico.
  const recordAmount =
    payment.paidAmount !== undefined || existing.paidAmount !== null;
  const claim = await prisma.invoice.updateMany({
    where: {
      id,
      tenantId,
      space: existing.space,
      status: "PENDING",
      paymentId: null,
      deletedAt: null,
      // Dois pagamentos ao mesmo tempo (duplo clique, duas abas): só grava
      // quem leu o mesmo valor pago — o outro não soma em cima.
      paidAmount: existing.paidAmount,
    },
    data: {
      paidAt,
      ...(recordAmount ? { paidAmount: step.paidAmount } : {}),
      ...(payment.paymentMethod
        ? { paymentMethod: payment.paymentMethod }
        : {}),
      ...(step.settles ? { status: "PAID" as const } : {}),
    },
  });

  if (claim.count !== 1) {
    // Não venceu — relê o estado atual pra decidir a resposta certa. Nunca
    // "reverte"/sobrescreve o que já está lá (status/paidAt/paymentId).
    const current = await prisma.invoice.findFirst({
      where: { id, tenantId, space: existing.space },
      include: includeClient,
    });
    if (current?.status === "PAID") {
      if (current.paymentId) {
        // Paga pelo GATEWAY — a baixa manual nunca pode alterar isso.
        // Conflito amigável; o reparo desse caminho é o replay do próprio
        // webhook/Payment (cobranca/repository.ts), nunca por aqui.
        throw new BadRequestError(
          "Esta fatura já está paga pelo gateway — a página será atualizada.",
        );
      }
      // Hotfix pós-#281 (item 6/7): já paga MANUALMENTE antes (paymentId
      // null) — nunca cria um 2º evento `invoice.paid_manually`, nunca
      // reescreve status/paidAt, mas PERMITE reexecutar a orquestração
      // pós-pagamento. É o que torna uma falha pós-commit da 1ª baixa
      // manual (ex.: `reevaluateClientBillingBlock` lançando, item 8)
      // reparável pelo MESMO comando manual, em vez de travar pra sempre
      // atrás de um "já está paga" genérico.
      const { afterInvoiceSettled } =
        await import("@backend/lib/cobranca/repository");
      await afterInvoiceSettled(current, current.paidAt ?? paidAt);
      return toInvoiceDTO(current);
    }
    if (current?.status === "CANCELLED") {
      throw new BadRequestError(
        "Esta fatura foi cancelada e não pode receber uma baixa manual.",
      );
    }
    if (
      current?.status === "PENDING" &&
      !current.paymentId &&
      !current.deletedAt
    ) {
      throw new ConflictError(PAYMENT_STALE);
    }
    throw new BadRequestError(
      "Esta fatura não pode receber uma baixa manual agora.",
    );
  }

  const settled = await prisma.invoice.findUniqueOrThrow({
    where: { id },
    include: includeClient,
  });

  await auditInvoice(
    settled,
    "INVOICE_PAID",
    { id: userId ?? null, name: opts.actorName },
    [
      { field: "status", from: "PENDING", to: settled.status },
      {
        field: "pagamento",
        from: null,
        to: step.settles ? "integral" : "parcial",
      },
      ...(payment.paymentMethod
        ? [{ field: "paymentMethod", from: null, to: payment.paymentMethod }]
        : []),
    ],
  );
  if (!step.settles) return toInvoiceDTO(settled);

  await logCommercialEvent({
    tenantId: settled.tenantId,
    space: settled.space,
    type: "invoice.paid_manually",
    message: "Fatura marcada como paga manualmente.",
    invoiceId: settled.id,
    userId,
    metadata: {
      invoiceId: settled.id,
      userId: userId ?? null,
      source: "manual",
    },
  });

  const { afterInvoiceSettled } =
    await import("@backend/lib/cobranca/repository");
  await afterInvoiceSettled(settled, paidAt);

  return toInvoiceDTO(settled);
}

export async function postponeInvoice(
  id: string,
  scope: FinanceScope,
): Promise<InvoiceDTO> {
  const existing = await getInvoice(id, scope);
  if (!existing) throw new NotFoundError("Lançamento não encontrado");
  // Adiar volta a fatura para PENDING — numa de fechamento cancelada, isso
  // a reativaria.
  assertBillingRunInvoiceEditable(existing, { status: "PENDING" });
  // Série do ciclo de vida (4C.1): o vencimento decide a posição da próxima
  // fatura — adiar pularia ou repetiria competências.
  assertLifecycleSeriesPostponable(existing);
  // Mesmo motivo, para qualquer lançamento: cancelado não reabre.
  if (existing.status === "CANCELLED") {
    throw new BadRequestError("Lançamento cancelado não pode ser adiado.");
  }
  const i = await prisma.invoice.update({
    where: { id },
    data: {
      dueDate: addOneMonth(new Date(existing.dueDate)),
      status: "PENDING",
      // `recurringSpawned` fica como está (Bug-008): numa série já
      // materializada a sucessora existe, e zerar faria o cron recriar todas
      // as seguintes. A cauda continua `false` e a série segue dela.
      // Adiar desfaz uma baixa ("não foi paga"), mas não apaga o que já foi
      // pago de um parcial: o saldo é que vai para o mês seguinte.
      ...(existing.partial
        ? {}
        : { paidAt: null, paidAmount: null, paymentMethod: null }),
    },
    include: includeClient,
  });
  // Adiar tira a fatura do vencido → reavalia (pode desbloquear o cliente).
  await reevaluateClientBillingBlock(i.clientId);
  // Adiar pode empurrar o vencimento para outro ano (muda a soma anual).
  if (affectsOperationalCost(i)) await recalcPricesForSpace(i.space);
  return toInvoiceDTO(i);
}

/**
 * Exclusão LÓGICA (`deletedAt`) — nada de lançamento é apagado do banco. É a
 * saída para lançamento duplicado; o resto se cancela com motivo. Quem pode
 * chamar é decidido na rota (`assertCanDeleteInvoice`).
 */
export async function softDeleteInvoice(
  id: string,
  scope: FinanceScope,
  actor?: FinanceActor,
): Promise<void> {
  const existing = await getInvoice(id, scope);
  if (!existing) throw new NotFoundError("Lançamento não encontrado");
  assertBillingRunInvoiceRemovable(existing);
  // Série do ciclo de vida (4C.2): excluir deixaria a anterior "já gerou a
  // próxima" sem sucessora e a série morreria em silêncio — cancela-se.
  assertLifecycleSeriesRemovable(existing);
  await assertBoltenReconciledInvoiceRemovable(existing);
  const removed = await prisma.invoice.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
  await auditInvoice(removed, "INVOICE_DELETED", actor, [
    { field: "deletedAt", from: null, to: removed.deletedAt?.toISOString() },
  ]);
  // Excluir despesa da empresa muda o custo/hora → sincroniza o catálogo.
  if (affectsOperationalCost(existing)) {
    await recalcPricesForSpace(existing.space);
  }
}

/**
 * Resultado de `spawnNextOccurrence`:
 * - `created`: esta chamada venceu o claim e criou o sucessor agora.
 * - `existing`: outro worker venceu o claim ANTES e já criou o sucessor
 *   (identificado com segurança, nunca "o mais recente" — ver comentário
 *   da função); quem perde a corrida ainda PRECISA continuar a cadeia a
 *   partir dele, nunca parar como se nada tivesse acontecido (hotfix pós-
 *   #279 — a versão anterior tratava "perdeu o claim" e "nunca mais tem o
 *   que fazer" como a mesma coisa, cortando o front-load/materialização
 *   pela metade sempre que perdia UMA corrida no meio do caminho).
 * - `waiting` (Bug-051): os meses até o horizonte já têm título, ou a série
 *   chegou ao fim (Feature-080). A semente NÃO é marcada: a série retoma daqui
 *   numa rodada futura, ou se o fim for estendido.
 * - `not_applicable`: o seed deixou de ser elegível de verdade (cancelado,
 *   deixou de ser recorrente, ou foi apagado) — aí sim a cadeia para.
 *
 * `previousDue`: vencimento da posição anterior à ocorrência. É o da semente,
 * ou o do último mês coberto que foi pulado.
 */
type SpawnResult =
  | { kind: "created"; invoice: Invoice; previousDue: Date }
  | { kind: "existing"; invoice: Invoice; previousDue: Date }
  | { kind: "waiting" }
  | { kind: "not_applicable" };

/** Contexto de uma rodada do motor: quem pediu e o que foi pulado. */
interface SpawnRun {
  userId?: string;
  /** Ids dos títulos que já cobriam o mês (Bug-051), para o log da rodada. */
  skipped: Set<string>;
}

/** Até onde a rodada pode criar. Ver `planNextOccurrence`. */
type Horizon = (due: Date, previousDue: Date) => boolean;

/** Um registro por rodada que criou algo; só ids, nunca valor ou descrição. */
async function logSkippedMonths(
  space: string,
  run: SpawnRun,
  created: number,
): Promise<void> {
  if (!run.skipped.size || !created) return;
  try {
    await logInfo({
      scope: "financeiro",
      action: "recurring-month-covered",
      message: `Recorrência: ${run.skipped.size} mês(es) já tinham título e foram pulados.`,
      space,
      metadata: { invoiceIds: [...run.skipped].slice(0, 100).join(",") },
    });
  } catch {
    // Log é secundário: nunca derruba a geração.
  }
}

/**
 * Cria a próxima ocorrência de `inv` (clona os campos, avança `dueDate`
 * conforme `recurrenceCadence` — mensal por padrão) e marca `inv` como já
 * gerada (`recurringSpawned: true`).
 *
 * PR9A (corrige duplicação sob concorrência real — cron × cron, cron ×
 * "Gerar recorrentes" manual): a versão anterior fazia
 * `create` + `update({where:{id}})` incondicional num array-transaction —
 * as DUAS operações sempre rodavam juntas atomicamente, mas o `update` não
 * tinha nenhuma condição, então 2 chamadas concorrentes pro MESMO seed
 * (cada uma lendo `recurringSpawned:false` antes de qualquer commit)
 * criavam 2 ocorrências duplicadas. Agora é uma transação INTERATIVA:
 * primeiro reivindica o seed com um `updateMany` condicional (mesmo idioma
 * de `claimContractSignature`/`claimProposalSent`) revalidando as MESMAS
 * regras da seleção original (recurring/status/tenant/space/not-deleted) —
 * nunca confia no objeto `inv` lido ANTES da transação como autoridade.
 *
 * Hotfix pós-#279: perder o claim NÃO significa "nada a fazer" — significa
 * "outro worker pode já ter criado o sucessor, e quem chamou (front-load de
 * uma Proposta nova, ou o cron mensal) ainda precisa da cadeia completa pra
 * continuar a partir dele". Por isso, ao perder, relê o seed fresco: se
 * ainda está elegível mas já `recurringSpawned`, resolve o sucessor EXATO
 * (nunca "o mais recente") por `recurringGroupId` + a `dueDate` esperada
 * (`nextRecurringDueDate`, ou a da regra antiga para sucessor legado —
 * a MESMA conta que quem venceu usou pra criar) — exatamente 1 resultado
 * esperado; 0 ou mais de 1 é estado inconsistente, nunca "escolhe
 * arbitrariamente": falha fechado com erro observável. Só quando o seed
 * genuinamente deixou de ser elegível (cancelado, não-recorrente, ou
 * apagado) é que a cadeia realmente para (`not_applicable`).
 *
 * Se o `create` falhar por qualquer motivo, a transação inteira reverte —
 * `recurringSpawned` volta a `false` (nunca fica "meio feito").
 *
 * `proposalId` é copiado igual a `contractId`/`recurringGroupId` — sem isso,
 * ocorrências futuras de uma recorrente nascida de uma Proposta perdiam o
 * vínculo a partir da 2ª ocorrência em diante (a semente ficava correta, só
 * ela). `null` quando a origem não tem Proposta (despesa/receita recorrente
 * avulsa, ex.: ferramenta, salário) continua propagando `null` normalmente.
 * Ocorrências novas NUNCA herdam `isInitialCharge` (sempre `false` — nunca
 * setado no `data` abaixo, então fica no `@default(false)` do schema),
 * preservado exatamente como antes.
 */
/**
 * Dia do vencimento da primeira fatura da série (a criada primeiro, mesmo
 * excluída ou cancelada — o dia da série não muda com isso). Bug-010.
 */
async function seriesAnchorDay(
  tx: Prisma.TransactionClient,
  inv: Invoice,
): Promise<number | null> {
  if (!inv.recurringGroupId) return null;
  const root = await tx.invoice.findFirst({
    where: {
      tenantId: inv.tenantId,
      space: inv.space,
      recurringGroupId: inv.recurringGroupId,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { dueDate: true },
  });
  return root ? root.dueDate.getUTCDate() : null;
}

/** Títulos que podem cobrir um mês depois da semente (Bug-051). */
function coverageRows(tx: Prisma.TransactionClient, seed: Invoice) {
  const firstOfNextMonth = new Date(
    Date.UTC(seed.dueDate.getUTCFullYear(), seed.dueDate.getUTCMonth() + 1, 1),
  );
  return tx.invoice.findMany({
    where: {
      id: { not: seed.id },
      tenantId: seed.tenantId,
      space: seed.space,
      type: seed.type,
      deletedAt: null,
      dueDate: { gte: firstOfNextMonth },
      OR: [
        ...(seed.recurringGroupId
          ? [{ recurringGroupId: seed.recurringGroupId }]
          : []),
        {
          recurring: false,
          recurringGroupId: null,
          clientId: seed.clientId,
          status: { not: "CANCELLED" as const },
        },
      ],
    },
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
}

async function spawnNextOccurrence(
  inv: Invoice,
  run: SpawnRun,
  allows: Horizon,
): Promise<SpawnResult> {
  return prisma.$transaction(async (tx) => {
    // Bug-051: uma geração por série de cada vez. Sem isto, duas sementes da
    // MESMA série (cron × botão) checariam o mês antes de a outra gravar.
    await lockSeries(tx, inv);

    // Decide ANTES do claim: mês coberto até o horizonte não pode marcar a
    // semente, senão a série morreria. Se a semente já gerou, o claim abaixo
    // falha e o caminho de "outro worker venceu" resolve.
    const seed = await tx.invoice.findFirst({
      where: { id: inv.id, tenantId: inv.tenantId, space: inv.space },
    });
    if (!seed) return { kind: "not_applicable" };
    const plan = planNextOccurrence({
      seed,
      months: monthsForCadence(seed.recurrenceCadence),
      anchorDay: await seriesAnchorDay(tx, seed),
      rows: await coverageRows(tx, seed),
      allows,
    });
    if (plan.kind === "waiting" && !seed.recurringSpawned) {
      return { kind: "waiting" };
    }

    const claim = await tx.invoice.updateMany({
      where: {
        id: inv.id,
        tenantId: inv.tenantId,
        space: inv.space,
        recurring: true,
        recurringSpawned: false,
        // Série do ciclo de vida (4C.1) não é do motor genérico.
        recurrenceManagedBy: null,
        deletedAt: null,
        status: { not: "CANCELLED" },
      },
      data: { recurringSpawned: true },
    });

    if (claim.count === 1 && plan.kind !== "waiting") {
      for (const id of plan.skipped) run.skipped.add(id);
      const { previousDue } = plan;
      if (plan.kind === "existing") {
        // A série já tem ocorrência viva no mês. Só continua dela se ninguém
        // continuou ainda; senão a cadeia já tem dono.
        if (!plan.row.recurring || plan.row.recurringSpawned) {
          return { kind: "not_applicable" };
        }
        const invoice = await tx.invoice.findUniqueOrThrow({
          where: { id: plan.row.id },
        });
        return { kind: "existing", invoice, previousDue };
      }
      // Recarrega sob a transação — a leitura que decide o QUE clonar
      // nunca é o snapshot pré-transação.
      const fresh = await tx.invoice.findUniqueOrThrow({
        where: { id: inv.id },
      });

      const invoice = await tx.invoice.create({
        data: {
          tenantId: fresh.tenantId,
          space: fresh.space,
          clientId: fresh.clientId,
          type: fresh.type,
          description: fresh.description,
          amount: fresh.amount,
          dueDate: plan.dueDate,
          status: "PENDING",
          recurring: true,
          recurringSpawned: false,
          recurrenceCadence: fresh.recurrenceCadence,
          recurringGroupId: fresh.recurringGroupId,
          recurrenceEndDate: fresh.recurrenceEndDate,
          recurrenceMaxOccurrences: fresh.recurrenceMaxOccurrences,
          category: fresh.category,
          notes: fresh.notes,
          contractId: fresh.contractId,
          proposalId: fresh.proposalId,
          lineType: fresh.lineType,
          createdById: run.userId ?? fresh.createdById,
        },
      });
      return { kind: "created", invoice, previousDue };
    }

    // Perdeu o claim — nunca assume por que sozinho. Relê o seed fresco
    // pra decidir entre "outro worker já criou o sucessor" (existing) e
    // "isto genuinamente não se aplica mais" (not_applicable).
    const fresh = await tx.invoice.findFirst({
      where: { id: inv.id, tenantId: inv.tenantId, space: inv.space },
    });
    if (
      !fresh ||
      fresh.deletedAt ||
      !fresh.recurring ||
      fresh.status === "CANCELLED" ||
      // Série do ciclo de vida (4C.1): quem continua é o ciclo, não este motor.
      fresh.recurrenceManagedBy !== null
    ) {
      return { kind: "not_applicable" };
    }
    if (!fresh.recurringSpawned) {
      // O claim falhou mas o seed continua elegível E ainda não marcado
      // como gerado — não bate com nenhuma explicação segura (nem "outro
      // worker venceu", nem "não se aplica mais"). Nunca finge sucesso.
      throw new Error(
        `spawnNextOccurrence: claim falhou pro seed ${inv.id}, mas o estado fresco não explica por quê (recurringSpawned ainda false, elegível). Estado inconsistente — falha fechado.`,
      );
    }

    // Outro worker venceu — resolve o sucessor EXATO que ele criou, nunca
    // "o mais recente". A dueDate esperada é a MESMA conta que
    // `spawnNextOccurrence` usa pra criar (acima) — se o vencedor seguiu a
    // mesma regra (sempre segue, é a única função que cria sucessores),
    // bate exatamente.
    if (!fresh.recurringGroupId) {
      throw new Error(
        `spawnNextOccurrence: seed ${fresh.id} perdeu o claim mas não tem recurringGroupId — impossível localizar o sucessor com segurança. Falha fechado.`,
      );
    }
    const months = monthsForCadence(fresh.recurrenceCadence);
    const expectedDueDate = nextRecurringDueDate(
      fresh.dueDate,
      months,
      await seriesAnchorDay(tx, fresh),
    );
    // Sucessor criado antes do Bug-010 seguiu a regra antiga (dia cortado).
    const legacyDueDate = addMonths(fresh.dueDate, months);
    const candidates = await tx.invoice.findMany({
      where: {
        tenantId: fresh.tenantId,
        space: fresh.space,
        recurringGroupId: fresh.recurringGroupId,
        dueDate: { in: [expectedDueDate, legacyDueDate] },
        deletedAt: null,
        // Reforço de consistência (nunca o critério primário): um sucessor
        // de verdade sempre copia estes campos do seed, idênticos.
        proposalId: fresh.proposalId,
        contractId: fresh.contractId,
        lineType: fresh.lineType,
        type: fresh.type,
      },
    });
    if (candidates.length === 1) {
      return {
        kind: "existing",
        invoice: candidates[0],
        previousDue: fresh.dueDate,
      };
    }
    if (candidates.length === 0) {
      // Bug-051: o vencedor pode ter pulado meses cobertos (ou seguido uma
      // ocorrência da série em outro dia do mês). O sucessor é a ocorrência
      // viva do PRIMEIRO mês da série depois da semente; duas no mesmo mês
      // continuam sendo ambiguidade.
      const later = await tx.invoice.findMany({
        where: {
          id: { not: fresh.id },
          tenantId: fresh.tenantId,
          space: fresh.space,
          recurringGroupId: fresh.recurringGroupId,
          type: fresh.type,
          deletedAt: null,
          status: { not: "CANCELLED" },
          dueDate: { gt: fresh.dueDate },
        },
        orderBy: { dueDate: "asc" },
        take: 2,
      });
      if (
        later.length === 1 ||
        (later.length === 2 &&
          monthIndex(later[0].dueDate) !== monthIndex(later[1].dueDate))
      ) {
        return {
          kind: "existing",
          invoice: later[0],
          previousDue: addMonths(later[0].dueDate, -months),
        };
      }
      throw new Error(
        `spawnNextOccurrence: seed ${fresh.id} perdeu o claim (recurringSpawned já true) mas nenhum sucessor foi encontrado em ${expectedDueDate.toISOString()} — estado inconsistente. Falha fechado, nunca finge sucesso.`,
      );
    }
    throw new Error(
      `spawnNextOccurrence: seed ${fresh.id} tem ${candidates.length} sucessores candidatos em ${expectedDueDate.toISOString()} — duplicação ou inconsistência histórica. Falha fechado, nunca escolhe arbitrariamente.`,
    );
  });
}

/**
 * Ao nascer uma cobrança recorrente, já gera as ocorrências seguintes até
 * dezembro do ANO do vencimento inicial (ex.: criada em abril → já cria
 * maio..dezembro de uma vez), respeitando a cadência (mensal/trimestral/
 * semestral/anual) — não precisa esperar o botão/cron avançar ciclo a ciclo
 * pra ver o ano inteiro. A última ocorrência gerada fica com
 * `recurringSpawned: false`, então o mecanismo existente (botão "Gerar
 * recorrentes"/cron) continua a cadeia pro ano seguinte sem mudança nenhuma
 * neles. Retorna quantas ocorrências novas foram criadas.
 */
async function materializeThroughYearEnd(
  seed: Invoice,
  run: SpawnRun,
): Promise<{ count: number; waiting: boolean }> {
  const year = seed.dueDate.getUTCFullYear();
  const months = monthsForCadence(seed.recurrenceCadence);
  const withinYear: Horizon = (due) => due.getUTCFullYear() <= year;
  let current = seed;
  let count = 0;
  let waiting = false;
  while (true) {
    const nextDue = addMonths(current.dueDate, months);
    if (nextDue.getUTCFullYear() > year) break;
    const result = await spawnNextOccurrence(current, run, withinYear);
    // Hotfix pós-#279: "existing" (outro worker já criou o sucessor) TAMBÉM
    // avança a cadeia — o índice do loop representa a progressão da
    // ocorrência no calendário, não quantas ESTE worker criou. Só
    // "not_applicable" (seed genuinamente não elegível mais) para de vez, e
    // "waiting" (Bug-051: o resto do ano já tem título) até a próxima rodada.
    if (result.kind === "waiting") waiting = true;
    if (result.kind === "not_applicable" || result.kind === "waiting") break;
    current = result.invoice;
    if (result.kind === "created") count++;
  }
  return { count, waiting };
}

/** Materialização de um lançamento recorrente recém-criado. */
async function materializeFromCreation(
  seed: Invoice,
  userId?: string,
): Promise<number> {
  const run: SpawnRun = { userId, skipped: new Set() };
  const { count } = await materializeThroughYearEnd(seed, run);
  await logSkippedMonths(seed.space, run, count);
  return count;
}

/**
 * Front-load de uma Proposta aceita: gera as ocorrências restantes até
 * completar exatamente 12 meses de contrato a partir da semente (a semente já
 * conta como a 1ª), independente de virada de ano calendário — diferente de
 * `materializeThroughYearEnd` (que para em 31/dez e sub-geraria para aceites
 * no meio do ano). Ex.: cadência trimestral → 4 ocorrências no total (a
 * semente + 3); anual → só a semente. A última ocorrência gerada fica com
 * `recurringSpawned: false`, então o motor existente (`generateRecurringInvoices`)
 * continua a cadeia pros anos seguintes, na mesma cadência.
 *
 * Exportada (hotfix pós-#279) só pra permitir teste determinístico de
 * concorrência real (barreira de transação — nunca `Promise.all`
 * aleatório) contra `generateRecurringInvoices`; nenhum outro chamador de
 * produção usa isto fora de `createInvoice`.
 */
export async function materializeProposalYear(
  seed: Invoice,
  userId?: string,
): Promise<number> {
  const end = monthIndex(seed.dueDate) + 12;
  // Por data, não por contagem: um mês já coberto (Bug-051) ocupa a posição
  // dele e não empurra a série para além dos 12 meses.
  const withinContractYear: Horizon = (due) => monthIndex(due) < end;
  const run: SpawnRun = { userId, skipped: new Set() };
  let current = seed;
  let count = 0;
  while (true) {
    const result = await spawnNextOccurrence(current, run, withinContractYear);
    // Hotfix pós-#279: mesma regra de materializeThroughYearEnd — "existing"
    // avança a cadeia sem contar como criada por ESTE worker.
    if (result.kind === "not_applicable" || result.kind === "waiting") break;
    if (monthIndex(result.invoice.dueDate) >= end) break;
    current = result.invoice;
    if (result.kind === "created") count++;
  }
  await logSkippedMonths(seed.space, run, count);
  return count;
}

/**
 * Avança UMA série cujo ciclo já chegou (cron e botão "Gerar recorrentes").
 *
 * Regra de sempre: materializa até 31/12 do ano da fatura. Quando a PRÓXIMA
 * ocorrência já cai no ano seguinte (cauda em dezembro, trimestral de
 * novembro, qualquer anual), `materializeThroughYearEnd` pararia sem criar
 * nada — e a série morreria ali, porque nada mais continua a cadeia. Nesse
 * caso cria exatamente essa próxima; o restante do ano novo vem quando o
 * ciclo dela chegar, na rodada do mês dela. Horizonte por rodada: o ano da
 * fatura selecionada, ou só a próxima se ela já é do ano seguinte.
 *
 * DECISÃO (Bug-051, 2027-01-02): o horizonte continua sendo o ano inteiro. O
 * planejamento de contas e o custo/hora do Precifica (`computeCostPerHour`)
 * somam as ocorrências reais do ano; criar só a próxima os deixaria errados. O
 * que mudou é que mês com título (`recurrence-coverage.ts`) é pulado.
 *
 * Com o resto do ano coberto por títulos lançados à parte, a cauda fica como
 * está e a série retoma quando o último mês coberto chega — como se ele fosse
 * a cauda. Assim ela não morre nem adianta o ano seguinte.
 *
 * Só para o cron/botão: a criação de um lançamento (`createInvoice`) segue
 * materializando apenas até o fim do ano do vencimento, como antes.
 */
async function advanceDueSeries(tail: Invoice, run: SpawnRun): Promise<number> {
  const nextDue = addMonths(
    tail.dueDate,
    monthsForCadence(tail.recurrenceCadence),
  );
  if (nextDue.getUTCFullYear() <= tail.dueDate.getUTCFullYear()) {
    const year = await materializeThroughYearEnd(tail, run);
    if (year.count > 0 || !year.waiting) return year.count;
  }
  // A próxima livre está depois do ano da cauda: só quando a posição anterior
  // (a própria cauda ou o último mês coberto) já chegou.
  const limit = startOfNextMonth();
  const result = await spawnNextOccurrence(
    tail,
    run,
    (_due, previousDue) => previousDue < limit,
  );
  if (result.kind !== "created") return 0;
  // Vários meses cobertos até dentro do ano novo: completa o ano dele, como
  // qualquer cauda no meio do ano.
  const sameYear =
    result.invoice.dueDate.getUTCFullYear() ===
    result.previousDue.getUTCFullYear();
  if (!sameYear) return 1;
  return 1 + (await materializeThroughYearEnd(result.invoice, run)).count;
}

/**
 * Continua as séries recorrentes cujo ciclo já chegou (cauda com vencimento
 * neste mês ou antes, que ainda não gerou a próxima): cria as ocorrências até
 * 31/12 do ano da cauda ou, se a próxima já é do ano seguinte, só ela (ver
 * `advanceDueSeries`). Por isso a rodada de janeiro cria fevereiro a dezembro
 * de uma vez. Cada lançamento tem no máximo um sucessor (`recurringSpawned`).
 * Idempotente na cadeia e no MÊS: rodar de novo não duplica, e mês que já tem
 * o título, na série ou lançado à parte, é pulado (Bug-051,
 * `recurrence-coverage.ts`). Retorna quantas foram criadas.
 *
 * `spaceOverride` permite chamar fora do escopo de uma requisição de painel
 * (ex.: o cron em /api/cron/financeiro-recorrentes, que não tem cookie/sessão
 * pra resolver o espaço ativo — por isso itera os espaços explicitamente).
 * Sem isso, usa o espaço ativo da requisição (botão "Gerar recorrentes").
 */
export async function generateRecurringInvoices(
  userId?: string,
  spaceOverride?: SpaceId,
): Promise<number> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const limit = startOfNextMonth();

  const due = await prisma.invoice.findMany({
    where: {
      tenantId: systemFinanceTenantId(),
      space,
      deletedAt: null,
      recurring: true,
      recurringSpawned: false,
      // As séries do ciclo de vida do cliente SaaS (4C.1) pertencem
      // exclusivamente a `lib/ciclo-vida/recorrencia-repository` — este motor
      // nunca as avança (nem o cron, nem o botão "Gerar recorrentes").
      recurrenceManagedBy: null,
      status: { not: "CANCELLED" },
      dueDate: { lt: limit },
      // Pausa a cobrança de cliente inadimplente/bloqueado: não gera a próxima
      // ocorrência até ele regularizar (faturas sem cliente seguem normal).
      OR: [{ clientId: null }, { client: { billingBlocked: false } }],
    },
  });

  let created = 0;
  let companyExpenseTouched = false;
  const run: SpawnRun = { userId, skipped: new Set() };
  for (const inv of due) {
    // Materializa até o fim do ANO DO VENCIMENTO de `inv`, não só a próxima
    // ocorrência — mesma lógica usada ao criar um lançamento recorrente novo.
    // Isso também corrige recorrentes antigas (criadas antes dessa lógica
    // existir) que só tinham a próxima ocorrência gerada mês a mês: no
    // próximo clique/cron elas pulam direto pro fim do ano. Na virada de ano,
    // garante ao menos a próxima (ver `advanceDueSeries`).
    let spawned: number;
    try {
      spawned = await advanceDueSeries(inv, run);
    } catch (err) {
      // Observabilidade só — o comportamento de hoje (uma falha interrompe o
      // lote inteiro) é preservado: relança o MESMO erro depois de logar.
      try {
        await logError({
          scope: "financeiro",
          action: "recurring-invoice-generation",
          error: err,
          message: `Falha ao materializar a recorrência da fatura ${inv.id}.`,
          space,
          metadata: {
            invoiceId: inv.id,
            recurringGroupId: inv.recurringGroupId ?? undefined,
          },
        });
      } catch {
        // logError não deveria lançar — se lançar, não pode substituir o
        // erro original relançado abaixo.
      }
      throw err;
    }
    created += spawned;
    if (affectsOperationalCost(inv)) companyExpenseTouched = true;
  }
  await logSkippedMonths(space, run, created);
  // Virada de ano: as ocorrências novas entram na soma anual do custo — um
  // recálculo só para o lote inteiro.
  if (created > 0 && companyExpenseTouched) await recalcPricesForSpace(space);
  return created;
}

// Relatórios/KPIs (getFinanceStats, getCashBalance, getDistributableProfit,
// getRealizedProfit, PARTNER_PAYOUT_CATEGORY) foram movidos pra ./stats.ts —
// leitura pura, sem nenhuma escrita, separada das operações transacionais
// deste arquivo. Reexportados abaixo pra nenhum consumidor precisar mudar o
// import de "@backend/lib/financeiro/repository".
export {
  getFinanceStats,
  getCashBalance,
  getDistributableProfit,
  getRealizedProfit,
  PARTNER_PAYOUT_CATEGORY,
} from "./stats";

/**
 * Conta a pagar "Repasse Bolten" já CONCILIADA com a apuração mensal (PR
 * 4D.2): o real foi rateado e a competência travada. Mudar valor, status ou
 * vencimento por fora desfaria o rateio — bloqueado. Anotações continuam
 * editáveis. Só consulta o banco para PAYABLE com ferramenta.
 */
async function assertBoltenReconciledInvoiceEditable(
  existing: InvoiceDTO,
  fields: Omit<InvoiceUpdateInput, "cancelReason">,
): Promise<void> {
  if (existing.type !== "PAYABLE" || !existing.toolId) return;
  const touchesMoney =
    changesMoneyFacts(existing, fields) ||
    (fields.status !== undefined && fields.status !== existing.status);
  if (!touchesMoney) return;
  const { isInvoiceLockedByBoltenCompetence } =
    await import("@backend/lib/external-addons/bolten-cost-accrual-repository");
  if (await isInvoiceLockedByBoltenCompetence(prisma, existing.id)) {
    throw new BadRequestError(
      "Esta conta a pagar já foi conciliada com a apuração do custo Bolten: valor, status e vencimento não podem mais ser alterados.",
    );
  }
}

async function assertBoltenReconciledInvoiceRemovable(
  existing: InvoiceDTO,
): Promise<void> {
  if (existing.type !== "PAYABLE" || !existing.toolId) return;
  const { isInvoiceLockedByBoltenCompetence } =
    await import("@backend/lib/external-addons/bolten-cost-accrual-repository");
  if (await isInvoiceLockedByBoltenCompetence(prisma, existing.id)) {
    throw new BadRequestError(
      "Esta conta a pagar já foi conciliada com a apuração do custo Bolten e não pode ser excluída.",
    );
  }
}
