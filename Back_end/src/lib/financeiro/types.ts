/**
 * Tipos do módulo Financeiro — LeadForge OS Fase 4.
 */

import type {
  Invoice,
  InvoiceType,
  InvoiceStatus,
  InvoiceLineType,
} from "@prisma/client";

export type { InvoiceType, InvoiceStatus, InvoiceLineType };

export const INVOICE_LINE_TYPES: InvoiceLineType[] = [
  "SETUP",
  "RECURRING_FEE",
  "MEDIA_BUDGET",
  "THIRD_PARTY_COST",
  "RENEWAL",
];

export const INVOICE_LINE_TYPE_LABELS: Record<InvoiceLineType, string> = {
  SETUP: "Setup/Implantação",
  RECURRING_FEE: "Mensalidade",
  MEDIA_BUDGET: "Verba de mídia",
  THIRD_PARTY_COST: "Custo de terceiro",
  RENEWAL: "Renovação",
};

export const INVOICE_TYPES: InvoiceType[] = ["RECEIVABLE", "PAYABLE"];

export const INVOICE_TYPE_LABELS: Record<InvoiceType, string> = {
  RECEIVABLE: "A receber",
  PAYABLE: "A pagar",
};

export const INVOICE_STATUSES: InvoiceStatus[] = [
  "PENDING",
  "PAID",
  "CANCELLED",
];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  PENDING: "Pendente",
  PAID: "Pago",
  CANCELLED: "Cancelado",
};

/**
 * Formas de pagamento registráveis à mão. Mesmos valores do painel da Karine,
 * para o agente financeiro falar o mesmo contrato nas duas APIs.
 */
export const PAYMENT_METHODS = [
  "pix",
  "transferencia",
  "dinheiro",
  "boleto",
  "cartao",
  "cheque",
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  pix: "Pix",
  transferencia: "Transferência",
  dinheiro: "Dinheiro",
  boleto: "Boleto",
  cartao: "Cartão",
  cheque: "Cheque",
};

export interface InvoiceDTO extends Omit<
  Invoice,
  | "amount"
  | "dueDate"
  | "paidAt"
  | "paidAmount"
  | "cancelledAt"
  | "chargeSentAt"
  | "createdAt"
  | "updatedAt"
  | "deletedAt"
  | "recurrenceEndDate"
> {
  amount: number;
  dueDate: string;
  paidAt: string | null;
  /** Valor pago acumulado; `null` num PAID = pago pelo valor integral. */
  paidAmount: number | null;
  cancelledAt: string | null;
  /** Quando a cobrança (link de pagamento) foi enviada ao cliente. */
  chargeSentAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Último dia em que a série pode vencer; `null` = sem fim (Feature-080). */
  recurrenceEndDate: string | null;
  /** Só na resposta da edição que mudou o fim: pendentes da série que já
   *  existiam depois dele. Não são cancelados sozinhos. */
  occurrencesAfterEnd?: number;
  /** Derivado: pendente e vencido. */
  overdue: boolean;
  /** Derivado: pendente com parte já paga ("Pendente · Parcial"). */
  partial: boolean;
  /** Derivado: quanto falta pagar (0 fora de PENDING). */
  remainingAmount: number;
  clientName?: string | null;
  /** Derivado: o cliente vinculado está bloqueado por inadimplência. */
  clientBillingBlocked?: boolean;
}

export interface InvoiceListFilters {
  q?: string;
  type?: InvoiceType;
  status?: InvoiceStatus;
  category?: string;
  overdueOnly?: boolean;
  /** Mês "01".."12" e ano "AAAA" do vencimento, como em `getFinanceStats`
   *  (`dueDateRangeFilter`). Ausentes = todos os lançamentos. */
  month?: string;
  year?: string;
}

/**
 * Categorias com indicador próprio (hoje só o Particular as tem): ficam FORA
 * de a receber, recebido, a pagar, pago e saldo previsto, e entram no "Total
 * pago". Precisam bater EXATAMENTE com `SPACES.*.categories`.
 */
export const SEPARATE_INDICATOR_CATEGORIES = [
  "Dívida",
  "Investimentos",
] as const;

/** Totais de uma categoria com indicador próprio, no período do filtro. */
export interface SeparateCategoryTotals {
  category: string;
  aPagar: number;
  pago: number;
  aReceber: number;
  recebido: number;
}

/** Planejamento do mês do Financeiro Pessoal (Feature-008). */
export interface MonthPlanning {
  /** Soma do que resta dos orçamentos de Gastos Variáveis:
   *  `max(orçamento − gasto, 0)` por aba com orçamento. */
  orcamentoRestante: number;
  /** Tudo o que sai no mês: total pago + falta pagar (já com o restante). */
  planejado: number;
  /** Tudo o que entra no mês: recebido + a receber, com as separadas. */
  receitas: number;
  /** `receitas − planejado`; negativo quando o mês fecha no vermelho. */
  sobra: number;
}

export interface FinanceStats {
  /** `true` quando os números excluem remuneração — a tela precisa dizer
   *  isso ao usuário em vez de chamar de "total". Ver getFinanceStats. */
  partial?: boolean;
  /** Saldo em aberto das contas a receber (parcial conta só o que falta). */
  aReceber: number;
  /** Valor efetivamente recebido, inclusive a parte paga de um parcial. */
  recebido: number;
  /** Saldo em aberto das contas a pagar (parcial conta só o que falta). */
  aPagar: number;
  /** Valor efetivamente pago, inclusive a parte paga de um parcial. */
  pago: number;
  emAtrasoCount: number;
  emAtrasoTotal: number;
  saldoPrevisto: number;
  /** Saldo de caixa acumulado (todo o histórico) — receitas pagas menos
   *  despesas pagas, incluindo distribuições de lucro já pagas aos sócios.
   *  `null` para quem não pode ver remuneração: o número embute a folha, e
   *  entregá-lo permitiria deduzir o que a lista esconde. Melhor ausente do
   *  que errado. */
  saldoCaixa: number | null;
  /** Lucro do período do filtro — receitas pagas menos despesas operacionais
   *  pagas (exclui distribuições de lucro aos sócios). */
  lucroPeriodo: number;
  /** Lucro acumulado disponível pra distribuir aos sócios (todo o histórico):
   *  lucro operacional acumulado menos o que já foi comprometido aos sócios. */
  lucroAcumulado: number | null;
  /** Dívida e Investimentos, quando o espaço tem essas categorias — fora dos
   *  totais acima. Vazio nos demais espaços (nada muda neles). */
  categoriasSeparadas: SeparateCategoryTotals[];
  /** Tudo o que foi pago no período, inclusive as categorias separadas. */
  totalPago: number;
  /** Tudo o que falta pagar no período, inclusive as categorias separadas e,
   *  com `planejamentoMes`, o restante dos orçamentos de Gastos Variáveis. */
  totalAPagar: number;
  /** Só no espaço com Gastos Variáveis e com mês e ano no filtro; `null` nos
   *  demais casos (a tela não mostra os cards). */
  planejamentoMes: MonthPlanning | null;
}

/**
 * Tudo que a camada de dados precisa saber sobre quem está consultando.
 *
 * Os dois campos vêm do guard (`requireFinance`), nunca do navegador, e são
 * obrigatórios de propósito: um valor-padrão aqui traria de volta exatamente
 * o que este hotfix removeu — um tenant assumido em silêncio.
 *
 * Mora em `types.ts` (e não em `repository.ts`) porque `stats.ts` também
 * precisa dele: declará-lo no repositório reabriria o ciclo de módulos que a
 * Fase 5.3 desfez.
 */
export interface FinanceScope {
  /** Resolvido e conferido no banco por `assertFinanceTenantId`. */
  tenantId: string;
  /** Pode ver salário e distribuição de lucro. */
  canSeeSensitive: boolean;
}
