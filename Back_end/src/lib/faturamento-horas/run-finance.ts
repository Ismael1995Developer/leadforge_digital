/**
 * Visão de gestão de UM fechamento — regras PURAS.
 *
 * Etapas que nunca se somam entre si, porque são o mesmo dinheiro em
 * momentos diferentes (ver `revenueStageOf`):
 * - PREVISTO: total de um DRAFT (ainda pode mudar);
 * - A FATURAR: total congelado de um FINALIZED — fechado, sem cobrança;
 * - FATURADO: INVOICED com Invoice viva (PENDING ou PAID);
 * - A RECEBER / RECEBIDO: a parte do faturado cuja Invoice está PENDING / PAID.
 * Invoice CANCELLED não conta em etapa nenhuma. O Financeiro do espaço soma
 * só Invoice; o fechamento é a origem analítica.
 *
 * Custo é operacional e analítico (LaborCostRate × tempo da entrada): nunca
 * vira lançamento no caixa — a folha já está lá como conta a pagar, e
 * somá-los contaria o mesmo custo duas vezes. Sem custo/hora configurado
 * para alguma hora, custo e margem daquela categoria ficam indisponíveis em
 * vez de parecerem menores do que são.
 */

import type {
  BillingLineSource,
  BillingRunStatus,
  InvoiceStatus,
} from "@prisma/client";

export type RunFinanceCategory = "PROJECT" | "TICKET" | "FEES" | "NON_BILLABLE";

export interface RunFinanceLineInput {
  sourceType: BillingLineSource;
  billable: boolean;
  amountCents: number;
  workedSeconds: number | null;
  /** Custo da entrada; null = sem custo/hora (ou entrada não encontrada). */
  laborCostCents: number | null;
}

export interface RunInvoiceFacts {
  id: string;
  status: InvoiceStatus;
  amountCents: number;
  dueDate: string;
  paidAt: string | null;
}

export interface RunFinanceBreakdown {
  category: RunFinanceCategory;
  seconds: number;
  revenueCents: number;
  costCents: number | null;
  marginCents: number | null;
}

export type RevenueStage = "EXPECTED" | "TO_INVOICE" | "INVOICED";

/**
 * Em qual etapa o valor de um fechamento está — cada valor cai em no máximo
 * UMA etapa. FINALIZED é sempre "a faturar", mesmo com Invoice já criada (a
 * janela de reconciliação de `invoiceBillingRun`): faturado exige INVOICED.
 * `collection` subdivide o faturado, nunca soma a ele.
 */
export function revenueStageOf(
  runStatus: string,
  invoiceStatus: string | null | undefined,
): {
  stage: RevenueStage | null;
  collection: "RECEIVABLE" | "RECEIVED" | null;
} {
  if (runStatus === "DRAFT") return { stage: "EXPECTED", collection: null };
  if (runStatus === "FINALIZED")
    return { stage: "TO_INVOICE", collection: null };
  if (runStatus === "INVOICED") {
    if (invoiceStatus === "PENDING")
      return { stage: "INVOICED", collection: "RECEIVABLE" };
    if (invoiceStatus === "PAID")
      return { stage: "INVOICED", collection: "RECEIVED" };
  }
  return { stage: null, collection: null };
}

export interface RunFinanceDTO {
  expectedCents: number;
  toInvoiceCents: number;
  billedCents: number;
  receivableCents: number;
  receivedCents: number;
  invoice: RunInvoiceFacts | null;
  /** `null` sem permissão de custo (owner/Master). */
  cost: {
    laborCostCents: number | null;
    secondsWithoutCost: number;
    marginCents: number | null;
    breakdown: RunFinanceBreakdown[];
  } | null;
}

function categoryOf(line: RunFinanceLineInput): RunFinanceCategory {
  if (
    line.sourceType === "BETA_MONITORING_FEE" ||
    line.sourceType === "EXTENDED_WARRANTY_FEE"
  )
    return "FEES";
  if (!line.billable) return "NON_BILLABLE";
  return line.sourceType === "PROJECT_TIME" ? "PROJECT" : "TICKET";
}

const ORDER: RunFinanceCategory[] = [
  "PROJECT",
  "TICKET",
  "FEES",
  "NON_BILLABLE",
];

export function summarizeRunFinance(input: {
  status: BillingRunStatus;
  totalAmountCents: number;
  lines: RunFinanceLineInput[];
  invoice: RunInvoiceFacts | null;
  canSeeCost: boolean;
}): RunFinanceDTO {
  const { status, totalAmountCents, invoice } = input;
  const { stage, collection } = revenueStageOf(status, invoice?.status);

  const result: RunFinanceDTO = {
    expectedCents: stage === "EXPECTED" ? totalAmountCents : 0,
    toInvoiceCents: stage === "TO_INVOICE" ? totalAmountCents : 0,
    billedCents: stage === "INVOICED" ? totalAmountCents : 0,
    receivableCents:
      collection === "RECEIVABLE" && invoice ? invoice.amountCents : 0,
    receivedCents:
      collection === "RECEIVED" && invoice ? invoice.amountCents : 0,
    invoice,
    cost: null,
  };
  if (!input.canSeeCost) return result;

  const acc = new Map<
    RunFinanceCategory,
    { seconds: number; revenue: number; cost: number; missing: boolean }
  >();
  let secondsWithoutCost = 0;
  for (const line of input.lines) {
    const cat = categoryOf(line);
    const row = acc.get(cat) ?? {
      seconds: 0,
      revenue: 0,
      cost: 0,
      missing: false,
    };
    const seconds = line.workedSeconds ?? 0;
    row.seconds += seconds;
    row.revenue += line.billable ? line.amountCents : 0;
    // Taxa fixa não tem hora trabalhada: custo zero, não "indisponível".
    if (cat !== "FEES") {
      if (line.laborCostCents == null) {
        row.missing = true;
        secondsWithoutCost += seconds;
      } else row.cost += line.laborCostCents;
    }
    acc.set(cat, row);
  }

  const breakdown = ORDER.filter((c) => acc.has(c)).map((category) => {
    const r = acc.get(category)!;
    return {
      category,
      seconds: r.seconds,
      revenueCents: r.revenue,
      costCents: r.missing ? null : r.cost,
      marginCents: r.missing ? null : r.revenue - r.cost,
    };
  });
  const missing = breakdown.some((b) => b.costCents == null);
  const laborCostCents = missing
    ? null
    : breakdown.reduce((sum, b) => sum + (b.costCents ?? 0), 0);
  result.cost = {
    laborCostCents,
    secondsWithoutCost,
    marginCents:
      laborCostCents == null
        ? null
        : breakdown.reduce((sum, b) => sum + b.revenueCents, 0) -
          laborCostCents,
    breakdown,
  };
  return result;
}
