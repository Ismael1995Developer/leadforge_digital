/**
 * Repositório do módulo Financeiro — contas a receber/pagar + KPIs.
 * Escopado pelo espaço ativo; soft delete; "em atraso" derivado.
 */

import { prisma } from "@/lib/prisma";
import { randomUUID } from "crypto";
import type { Invoice, Prisma } from "@prisma/client";
import { NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import type { SpaceId } from "@/lib/spaces/config";
import { addMonths, monthsForCadence } from "@/lib/shared/recurrence";
import { reevaluateClientBillingBlock } from "@/lib/clientes/blocking";
import { assertContractBillable } from "@/lib/cobranca/gate";
import { recalculateAllPrices } from "@/lib/precifica/versioning";
import type { InvoiceDTO, InvoiceListFilters, FinanceStats } from "./types";
import type { InvoiceCreateInput, InvoiceUpdateInput } from "./validation";

const TENANT_ID = "leadforge";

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
    await recalculateAllPrices(space);
  } catch (err) {
    console.error(
      "[financeiro] Falha ao recalcular preços após mudança de despesa:",
      err,
    );
  }
}

type InvoiceWithClient = Invoice & {
  client?: { companyName: string; billingBlocked?: boolean } | null;
};

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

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
  return {
    ...i,
    amount: Number(i.amount),
    dueDate: i.dueDate.toISOString(),
    paidAt: i.paidAt ? i.paidAt.toISOString() : null,
    chargeSentAt: i.chargeSentAt ? i.chargeSentAt.toISOString() : null,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
    deletedAt: i.deletedAt ? i.deletedAt.toISOString() : null,
    overdue: i.status === "PENDING" && i.dueDate < startOfToday(),
    clientName: i.client?.companyName ?? null,
    clientBillingBlocked: i.client?.billingBlocked ?? false,
  };
}

function toPrismaData(input: InvoiceCreateInput | InvoiceUpdateInput) {
  const { dueDate, paidAt, ...rest } = input;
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

export async function listInvoices(
  filters: InvoiceListFilters = {},
): Promise<InvoiceDTO[]> {
  const space = await getActiveSpaceId();
  const where: Prisma.InvoiceWhereInput = {
    tenantId: TENANT_ID,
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
  const rows = await prisma.invoice.findMany({
    where,
    orderBy: { dueDate: "asc" },
    include: includeClient,
  });
  return rows.map(toInvoiceDTO);
}

export async function getInvoice(id: string): Promise<InvoiceDTO | null> {
  const space = await getActiveSpaceId();
  const i = await prisma.invoice.findFirst({
    where: { id, tenantId: TENANT_ID, space, deletedAt: null },
    include: includeClient,
  });
  return i ? toInvoiceDTO(i) : null;
}

export async function createInvoice(
  input: InvoiceCreateInput &
    Partial<
      Pick<Invoice, "toolId" | "proposalId" | "userSpaceRoleId" | "contractId">
    >,
  userId?: string,
  spaceOverride?: SpaceId,
): Promise<InvoiceDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  // Ponto de entrada único da cobrança: uma fatura ligada a um contrato só
  // pode nascer depois da assinatura. Vale pra qualquer origem (aceite de
  // proposta, renovação, lançamento manual do painel) — ver lib/cobranca/gate.
  await assertContractBillable(input.contractId ?? null);
  const data = toPrismaData(input) as Prisma.InvoiceUncheckedCreateInput;
  const i = await prisma.invoice.create({
    data: {
      ...data,
      tenantId: TENANT_ID,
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
        : await materializeThroughYearEnd(i, userId);
    } catch (err) {
      // A linha semente já existe e é válida sozinha; o botão "Gerar
      // recorrentes"/cron (idempotente) cobre o que faltar. Não falha a
      // criação por causa disso.
      console.error(
        "[financeiro] Falha ao materializar ano do lançamento recorrente:",
        err,
      );
    }
  }

  // Despesa nova da empresa muda o custo/hora → sincroniza o catálogo.
  if (affectsOperationalCost(i)) await recalcPricesForSpace(i.space);

  return toInvoiceDTO({
    ...i,
    recurringSpawned: i.recurringSpawned || spawnedCount > 0,
  });
}

export async function updateInvoice(
  id: string,
  input: InvoiceUpdateInput,
): Promise<InvoiceDTO> {
  const existing = await getInvoice(id);
  if (!existing) throw new NotFoundError("Lançamento não encontrado");
  const i = await prisma.invoice.update({
    where: { id },
    data: toPrismaData(input) as Prisma.InvoiceUncheckedUpdateInput,
    include: includeClient,
  });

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

  return toInvoiceDTO(i);
}

/** Marca como pago (status PAID + paidAt = agora). */
export async function markPaid(id: string): Promise<InvoiceDTO> {
  const existing = await getInvoice(id);
  if (!existing) throw new NotFoundError("Lançamento não encontrado");
  const i = await prisma.invoice.update({
    where: { id },
    data: { status: "PAID", paidAt: new Date() },
    include: includeClient,
  });
  // Baixa manual também pode zerar a inadimplência do cliente → desbloqueia.
  await reevaluateClientBillingBlock(i.clientId);
  return toInvoiceDTO(i);
}

export async function postponeInvoice(id: string): Promise<InvoiceDTO> {
  const existing = await getInvoice(id);
  if (!existing) throw new NotFoundError("Lançamento não encontrado");
  const i = await prisma.invoice.update({
    where: { id },
    data: {
      dueDate: addOneMonth(new Date(existing.dueDate)),
      status: "PENDING",
      paidAt: null,
      recurringSpawned: false,
    },
    include: includeClient,
  });
  // Adiar tira a fatura do vencido → reavalia (pode desbloquear o cliente).
  await reevaluateClientBillingBlock(i.clientId);
  // Adiar pode empurrar o vencimento para outro ano (muda a soma anual).
  if (affectsOperationalCost(i)) await recalcPricesForSpace(i.space);
  return toInvoiceDTO(i);
}

export async function softDeleteInvoice(id: string): Promise<void> {
  const existing = await getInvoice(id);
  if (!existing) throw new NotFoundError("Lançamento não encontrado");
  await prisma.invoice.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
  // Excluir despesa da empresa muda o custo/hora → sincroniza o catálogo.
  if (affectsOperationalCost(existing)) {
    await recalcPricesForSpace(existing.space);
  }
}

/**
 * Cria a próxima ocorrência de `inv` (clona os campos, avança `dueDate`
 * conforme `recurrenceCadence` — mensal por padrão) e marca `inv` como já
 * gerada (`recurringSpawned: true`). Retorna a ocorrência recém-criada.
 *
 * `proposalId` é copiado igual a `contractId`/`recurringGroupId` — sem isso,
 * ocorrências futuras de uma recorrente nascida de uma Proposta perdiam o
 * vínculo a partir da 2ª ocorrência em diante (a semente ficava correta, só
 * ela). `null` quando a origem não tem Proposta (despesa/receita recorrente
 * avulsa, ex.: ferramenta, salário) continua propagando `null` normalmente.
 */
async function spawnNextOccurrence(
  inv: Invoice,
  userId?: string,
): Promise<Invoice> {
  const [created] = await prisma.$transaction([
    prisma.invoice.create({
      data: {
        tenantId: inv.tenantId,
        space: inv.space,
        clientId: inv.clientId,
        type: inv.type,
        description: inv.description,
        amount: inv.amount,
        dueDate: addMonths(
          inv.dueDate,
          monthsForCadence(inv.recurrenceCadence),
        ),
        status: "PENDING",
        recurring: true,
        recurringSpawned: false,
        recurrenceCadence: inv.recurrenceCadence,
        recurringGroupId: inv.recurringGroupId,
        category: inv.category,
        notes: inv.notes,
        contractId: inv.contractId,
        proposalId: inv.proposalId,
        lineType: inv.lineType,
        createdById: userId ?? inv.createdById,
      },
    }),
    prisma.invoice.update({
      where: { id: inv.id },
      data: { recurringSpawned: true },
    }),
  ]);
  return created;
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
  userId?: string,
): Promise<number> {
  const year = seed.dueDate.getUTCFullYear();
  const months = monthsForCadence(seed.recurrenceCadence);
  let current = seed;
  let count = 0;
  while (true) {
    const nextDue = addMonths(current.dueDate, months);
    if (nextDue.getUTCFullYear() > year) break;
    current = await spawnNextOccurrence(current, userId);
    count++;
  }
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
 */
async function materializeProposalYear(
  seed: Invoice,
  userId?: string,
): Promise<number> {
  const months = monthsForCadence(seed.recurrenceCadence);
  const occurrencesPerYear = Math.round(12 / months);
  let current = seed;
  let count = 0;
  for (let i = 1; i < occurrencesPerYear; i++) {
    current = await spawnNextOccurrence(current, userId);
    count++;
  }
  return count;
}

/**
 * Gera a PRÓXIMA ocorrência das cobranças recorrentes cujo ciclo já chegou
 * (vencimento neste mês ou antes e que ainda não geraram a próxima). Cada
 * lançamento gera no máximo um sucessor (marca `recurringSpawned`), formando
 * uma cadeia mês a mês. Idempotente: rodar de novo no mesmo mês não duplica.
 * Retorna quantas foram criadas.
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
      tenantId: TENANT_ID,
      space,
      deletedAt: null,
      recurring: true,
      recurringSpawned: false,
      status: { not: "CANCELLED" },
      dueDate: { lt: limit },
      // Pausa a cobrança de cliente inadimplente/bloqueado: não gera a próxima
      // ocorrência até ele regularizar (faturas sem cliente seguem normal).
      OR: [{ clientId: null }, { client: { billingBlocked: false } }],
    },
  });

  let created = 0;
  let companyExpenseTouched = false;
  for (const inv of due) {
    // Materializa até o fim do ANO DO VENCIMENTO de `inv`, não só a próxima
    // ocorrência — mesma lógica usada ao criar um lançamento recorrente novo.
    // Isso também corrige recorrentes antigas (criadas antes dessa lógica
    // existir) que só tinham a próxima ocorrência gerada mês a mês: no
    // próximo clique/cron elas pulam direto pro fim do ano.
    created += await materializeThroughYearEnd(inv, userId);
    if (affectsOperationalCost(inv)) companyExpenseTouched = true;
  }
  // Virada de ano: as ocorrências novas entram na soma anual do custo — um
  // recálculo só para o lote inteiro.
  if (created > 0 && companyExpenseTouched) await recalcPricesForSpace(space);
  return created;
}

function monthRangeUTC(year: number, month: number) {
  return {
    gte: new Date(Date.UTC(year, month - 1, 1)),
    lt: new Date(Date.UTC(year, month, 1)),
  };
}

function yearRangeUTC(year: number) {
  return {
    gte: new Date(Date.UTC(year, 0, 1)),
    lt: new Date(Date.UTC(year + 1, 0, 1)),
  };
}

/**
 * Filtro extra de `dueDate` a partir de month ("01".."12")/year ("AAAA")
 * opcionais, espelhando o filtro client-side de FinanceiroPanel
 * (groupByMonth + filtro pela chave "AAAA-MM"): com os dois, mês exato daquele
 * ano; só ano, o ano inteiro; só mês (qualquer ano), OR do mesmo mês em cada
 * ano que tiver lançamento no espaço (não dá pra fazer "mês de qualquer ano"
 * num único filtro de range, por isso o OR).
 */
async function dueDateRangeFilter(
  base: Prisma.InvoiceWhereInput,
  month?: string,
  year?: string,
): Promise<Prisma.InvoiceWhereInput> {
  if (!month && !year) return {};
  if (year && month)
    return { dueDate: monthRangeUTC(Number(year), Number(month)) };
  if (year) return { dueDate: yearRangeUTC(Number(year)) };

  const range = await prisma.invoice.aggregate({
    _min: { dueDate: true },
    _max: { dueDate: true },
    where: base,
  });
  if (!range._min.dueDate || !range._max.dueDate) return {};
  const minYear = range._min.dueDate.getUTCFullYear();
  const maxYear = range._max.dueDate.getUTCFullYear();
  const monthNum = Number(month);
  return {
    OR: Array.from({ length: maxYear - minYear + 1 }, (_, i) => ({
      dueDate: monthRangeUTC(minYear + i, monthNum),
    })),
  };
}

export async function getFinanceStats(
  filters: { category?: string; month?: string; year?: string } = {},
): Promise<FinanceStats> {
  const space = await getActiveSpaceId();
  const base: Prisma.InvoiceWhereInput = {
    tenantId: TENANT_ID,
    space,
    deletedAt: null,
    ...(filters.category ? { category: filters.category } : {}),
  };
  const today = startOfToday();
  const dateFilter = await dueDateRangeFilter(
    base,
    filters.month,
    filters.year,
  );

  const [
    aReceber,
    recebido,
    aPagar,
    pago,
    despesaOperPaga,
    emAtraso,
    saldoCaixa,
    lucroAcumulado,
  ] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        AND: [base, dateFilter, { type: "RECEIVABLE", status: "PENDING" }],
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        AND: [base, dateFilter, { type: "RECEIVABLE", status: "PAID" }],
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        AND: [base, dateFilter, { type: "PAYABLE", status: "PENDING" }],
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        AND: [base, dateFilter, { type: "PAYABLE", status: "PAID" }],
      },
    }),
    // Despesa OPERACIONAL paga no período (exclui distribuições de lucro) — pro
    // cálculo do lucro do período, que não deve descontar o pagamento a sócio.
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        AND: [
          base,
          dateFilter,
          { type: "PAYABLE", status: "PAID" },
          NOT_PAYOUT,
        ],
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      _count: { _all: true },
      where: {
        AND: [base, dateFilter, { status: "PENDING", dueDate: { lt: today } }],
      },
    }),
    getCashBalance(space),
    getDistributableProfit(space),
  ]);

  const n = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));
  const aReceberV = n(aReceber._sum.amount);
  const aPagarV = n(aPagar._sum.amount);
  const recebidoV = n(recebido._sum.amount);

  return {
    aReceber: aReceberV,
    recebido: recebidoV,
    aPagar: aPagarV,
    pago: n(pago._sum.amount),
    emAtrasoCount: emAtraso._count._all,
    emAtrasoTotal: n(emAtraso._sum.amount),
    saldoPrevisto: aReceberV - aPagarV,
    saldoCaixa,
    lucroPeriodo: recebidoV - n(despesaOperPaga._sum.amount),
    lucroAcumulado,
  };
}

/**
 * Saldo de caixa acumulado (todo o histórico, sem filtro de período): soma de
 * TODAS as receitas já pagas menos TODAS as despesas já pagas — inclui as
 * distribuições de lucro já pagas aos sócios (diferente de
 * `getRealizedProfit`, que as exclui de propósito pra não gerar um cálculo
 * circular no lucro operacional do mês). Representa o dinheiro que realmente
 * ficou "dentro" da empresa.
 */
export async function getCashBalance(space: SpaceId): Promise<number> {
  const [receitas, despesas] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "RECEIVABLE",
        status: "PAID",
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "PAYABLE",
        status: "PAID",
      },
    }),
  ]);
  const n = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));
  return n(receitas._sum.amount) - n(despesas._sum.amount);
}

/** Categoria usada nos lançamentos de distribuição de lucro — excluída do
 *  cálculo do lucro pra não subtrair a própria distribuição já feita. */
export const PARTNER_PAYOUT_CATEGORY = "Distribuição de lucro";

/** Filtro Prisma "não é distribuição de lucro" (cobre category NULL, que o
 *  `not` sozinho excluiria pela lógica de 3 valores do SQL). */
const NOT_PAYOUT: Prisma.InvoiceWhereInput = {
  OR: [{ category: null }, { category: { not: PARTNER_PAYOUT_CATEGORY } }],
};

/**
 * Lucro acumulado DISPONÍVEL pra distribuir aos sócios (todo o histórico):
 * (receitas pagas − despesas operacionais pagas, excluindo as próprias
 * distribuições) menos TUDO que já foi comprometido aos sócios (distribuições
 * lançadas, pagas ou pendentes). É o "fundo de caixa" distribuível — o lucro
 * que a empresa gerou e ainda não repassou aos sócios. Pode ser distribuído
 * mesmo que o mês corrente não tenha lucro isolado.
 */
export async function getDistributableProfit(space: SpaceId): Promise<number> {
  const n = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));
  const [receitas, despesasOper, payouts] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "RECEIVABLE",
        status: "PAID",
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "PAYABLE",
        status: "PAID",
        ...NOT_PAYOUT,
      },
    }),
    // Tudo que já foi comprometido aos sócios (pago ou pendente).
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "PAYABLE",
        category: PARTNER_PAYOUT_CATEGORY,
      },
    }),
  ]);
  return (
    n(receitas._sum.amount) -
    n(despesasOper._sum.amount) -
    n(payouts._sum.amount)
  );
}

/**
 * Lucro REALIZADO de um espaço no mês/ano informado: receitas já pagas menos
 * despesas já pagas (excluindo as próprias distribuições de lucro já
 * lançadas, senão um mês recalculado depois passaria a descontar o que já
 * foi distribuído aos sócios). Usada pelo cron de distribuição de lucro —
 * por isso recebe `space` explícito (sem cookie/sessão de espaço ativo).
 */
export async function getRealizedProfit({
  space,
  month,
  year,
}: {
  space: SpaceId;
  month: number;
  year: number;
}): Promise<number> {
  const range = monthRangeUTC(year, month);
  const [receitas, despesas] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "RECEIVABLE",
        status: "PAID",
        dueDate: range,
      },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: {
        tenantId: TENANT_ID,
        space,
        deletedAt: null,
        type: "PAYABLE",
        status: "PAID",
        dueDate: range,
        // `category: { not: X }` no Prisma/SQL exclui linhas com category
        // NULL (lógica de 3 valores do SQL) — a maioria das despesas não tem
        // categoria, então precisa do OR explícito pra não zerar a despesa.
        OR: [
          { category: null },
          { category: { not: PARTNER_PAYOUT_CATEGORY } },
        ],
      },
    }),
  ]);
  const n = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));
  return n(receitas._sum.amount) - n(despesas._sum.amount);
}
