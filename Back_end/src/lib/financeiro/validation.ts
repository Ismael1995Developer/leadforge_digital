/**
 * Schemas Zod do módulo Financeiro.
 */

import { z } from "zod";
import { isFuturePaymentDate, paymentFieldsError } from "./payment";
import { PAYMENT_METHODS } from "./types";
import { VARIABLE_EXPENSE_CATEGORIES } from "./gastos-variaveis";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const optDate = z.preprocess(
  emptyToUndef,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .optional(),
);

/** Data obrigatória YYYY-MM-DD. */
const reqDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data de vencimento");

/** Texto mascarado pt-BR ("1.234,56") vira número; número passa direto. */
const toMoney = (v: unknown): unknown => {
  if (typeof v === "string")
    return Number(v.replace(/\./g, "").replace(",", "."));
  return v;
};

/** Valor obrigatório (> 0). Aceita texto mascarado pt-BR (ex.: "1.234,56"). */
const reqNum = z.preprocess(
  toMoney,
  z.number().positive("Informe um valor válido"),
);

/** Valor opcional (> 0), mesmo parse de `reqNum`; vazio = ausente. */
const optNum = z.preprocess(
  (v) => (v === "" || v == null ? undefined : toMoney(v)),
  z.number().positive("Informe um valor pago maior que zero").optional(),
);

const optMethod = z.preprocess(
  emptyToUndef,
  z.enum(PAYMENT_METHODS, { error: "Forma de pagamento inválida" }).optional(),
);

/** Data opcional que aceita `null` ("sem data") — para apagar na edição. */
const nullableDate = z.preprocess(
  emptyToUndef,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .nullable()
    .optional(),
);

/** Teto de parcelas: 30 anos de série mensal. */
const MAX_OCCURRENCES = 360;

const FUTURE_PAYMENT = "A data do pagamento não pode ser futura.";

const invoiceObject = z.object({
  type: z.preprocess(
    emptyToUndef,
    z.enum(["RECEIVABLE", "PAYABLE"]).optional(),
  ),
  description: z.string().trim().min(2, "Informe a descrição").max(200),
  amount: reqNum,
  dueDate: reqDate,
  clientId: optStr(40),
  recurring: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
  // Cadência entre ocorrências recorrentes (sem BIWEEKLY — não é baseada em
  // meses, e nunca é usada como cadência de cobrança de Proposta/Financeiro).
  recurrenceCadence: z.preprocess(
    emptyToUndef,
    z.enum(["MONTHLY", "QUARTERLY", "SEMIANNUAL", "YEARLY"]).optional(),
  ),
  // Fim da série (Feature-080): até uma data OU um número de parcelas, com a
  // primeira incluída. `null` na edição tira o fim. Vale para a série inteira;
  // o servidor converte parcelas em data (`./recurrence-end.ts`).
  recurrenceEndDate: nullableDate,
  recurrenceMaxOccurrences: z.preprocess(
    (v) =>
      v === "" ? undefined : typeof v === "string" && v.trim() ? Number(v) : v,
    z
      .number("Número de parcelas inválido")
      .int("Número de parcelas inválido")
      .min(2, "Informe pelo menos 2 parcelas")
      .max(MAX_OCCURRENCES, `No máximo ${MAX_OCCURRENCES} parcelas`)
      .nullable()
      .optional(),
  ),
  status: z.preprocess(
    emptyToUndef,
    z.enum(["PENDING", "PAID", "CANCELLED"]).optional(),
  ),
  paidAt: optDate,
  // Valor efetivamente pago (acumulado). Menor que o valor num PENDING =
  // parcial; ausente num PAID = pago integral. Regras em `./payment.ts`.
  paidAmount: optNum,
  paymentMethod: optMethod,
  category: optStr(120),
  notes: optStr(2000),
  // Classificação comercial da linha (Fase 9 — §16). Opcional — origens
  // automáticas (proposta, renovação) já preenchem; lançamentos manuais de
  // verba de mídia/custo de terceiro usam este seletor no formulário.
  lineType: z.preprocess(
    emptyToUndef,
    z
      .enum([
        "SETUP",
        "RECURRING_FEE",
        "MEDIA_BUDGET",
        "THIRD_PARTY_COST",
        "RENEWAL",
      ])
      .optional(),
  ),
});

const TWO_ENDS =
  "Escolha um fim só para a série: uma data ou um número de parcelas.";

export const createInvoiceSchema = invoiceObject.superRefine((v, ctx) => {
  if (v.recurrenceEndDate && v.recurrenceMaxOccurrences) {
    ctx.addIssue({
      code: "custom",
      path: ["recurrenceEndDate"],
      message: TWO_ENDS,
    });
  }
  if ((v.recurrenceEndDate || v.recurrenceMaxOccurrences) && !v.recurring) {
    ctx.addIssue({
      code: "custom",
      path: [
        v.recurrenceEndDate ? "recurrenceEndDate" : "recurrenceMaxOccurrences",
      ],
      message: "O fim da série só vale para cobrança recorrente.",
    });
  }
  // Cancelar exige motivo e quem cancelou — coisa de um lançamento que já
  // existe. Nascer cancelado não tem nem uma coisa nem outra.
  if (v.status === "CANCELLED") {
    ctx.addIssue({
      code: "custom",
      path: ["status"],
      message:
        "Lançamento novo não nasce cancelado — lance e depois use “Cancelar com motivo”.",
    });
  }
  if (v.paidAt && isFuturePaymentDate(v.paidAt)) {
    ctx.addIssue({ code: "custom", path: ["paidAt"], message: FUTURE_PAYMENT });
  }
  const paymentError = paymentFieldsError({
    status: v.status ?? "PENDING",
    amount: v.amount,
    paidAmount: v.paidAmount ?? null,
  });
  if (paymentError) {
    ctx.addIssue({
      code: "custom",
      path: ["paidAmount"],
      message: paymentError,
    });
  }
});

/**
 * Edição. Tudo é opcional (inclusive valor/vencimento/descrição).
 *
 * Cancelar pela API segue o contrato do painel da Karine: `canceled: true` +
 * `cancelReason`. `cancel: true` é aceito como sinônimo. Os dois viram
 * `status: "CANCELLED"` na saída — e `status: "CANCELLED"` direto também
 * exige o motivo. Reabrir um cancelado não existe: `canceled: false` é
 * ignorado e o repositório recusa sair de CANCELLED.
 *
 * A coerência entre status, valor e valor pago depende do lançamento atual
 * (a edição pode mandar só um dos campos) — fica no repositório.
 */
export const updateInvoiceSchema = invoiceObject
  .partial()
  .extend({
    canceled: z.boolean().optional(),
    cancel: z.boolean().optional(),
    cancelReason: optStr(500),
  })
  .superRefine((v, ctx) => {
    if (v.recurrenceEndDate && v.recurrenceMaxOccurrences) {
      ctx.addIssue({
        code: "custom",
        path: ["recurrenceEndDate"],
        message: TWO_ENDS,
      });
    }
    const asked = v.canceled === true || v.cancel === true;
    if ((asked || v.status === "CANCELLED") && !v.cancelReason) {
      ctx.addIssue({
        code: "custom",
        path: ["cancelReason"],
        message: "Informe o motivo do cancelamento.",
      });
    }
    if (asked && v.status !== undefined && v.status !== "CANCELLED") {
      ctx.addIssue({
        code: "custom",
        path: ["status"],
        message: "Não é possível cancelar e mudar o status na mesma operação.",
      });
    }
    if (v.paidAt && isFuturePaymentDate(v.paidAt)) {
      ctx.addIssue({
        code: "custom",
        path: ["paidAt"],
        message: FUTURE_PAYMENT,
      });
    }
  })
  .transform(({ canceled, cancel, ...rest }) =>
    canceled === true || cancel === true
      ? { ...rest, status: "CANCELLED" as const }
      : rest,
  );

/**
 * Corpo de `POST /api/painel/financeiro/[id]/pagar`. Corpo vazio continua
 * quitando o saldo com data de agora — é o clique antigo, sem diálogo.
 * `paidAmount` é o valor DESTE pagamento (não o acumulado).
 *
 * `expectedPaidAmount` (opcional) é o valor já pago que quem registra viu
 * (0 se nada). Torna o pagamento parcial seguro contra repetição: reenviar a
 * mesma requisição, depois que a primeira entrou, encontra outro valor pago e
 * é recusado (409) em vez de somar duas vezes. O diálogo sempre manda.
 */
export const payInvoiceSchema = z
  .object({
    paidAt: optDate,
    paidAmount: optNum,
    paymentMethod: optMethod,
    expectedPaidAmount: z.preprocess(
      (v) => (v === "" || v == null ? undefined : toMoney(v)),
      z.number().min(0).optional(),
    ),
  })
  .superRefine((v, ctx) => {
    if (v.paidAt && isFuturePaymentDate(v.paidAt)) {
      ctx.addIssue({
        code: "custom",
        path: ["paidAt"],
        message: FUTURE_PAYMENT,
      });
    }
  });

/**
 * Corpo de `PUT /api/painel/usuarios/[id]/acesso-financeiro`: o conjunto
 * COMPLETO de capacidades daquele espaço (lista vazia revoga tudo). As regras
 * de combinação ficam em `access-grants.ts` (`normalizeFinanceGrants`).
 */
export const setFinanceGrantsSchema = z.object({
  space: z.string().trim().min(1, "Informe o espaço"),
  capabilities: z
    .array(z.enum(["READ", "WRITE", "SENSITIVE", "CONSOLIDATED"]))
    .max(4, "Capacidades demais"),
});

/**
 * Query de `GET /api/painel/financeiro/consolidado` (Feature-005): ano
 * obrigatório, mês opcional (sem ele, o ano inteiro) e espaços separados por
 * vírgula — só filtram DENTRO da lista consolidada (`resolveConsolidatedSpaces`).
 */
export const consolidatedQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12).optional(),
  spaces: z
    .string()
    .max(200)
    .optional()
    .transform((v) =>
      v
        ? v
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined,
    ),
});

/**
 * Mês de Gastos Variáveis (Feature-007): `GET gastos-variaveis` e
 * `GET orcamentos`. Sem mês/ano, o chamador usa o mês atual.
 */
export const variableExpenseMonthSchema = z.object({
  aba: optStr(40),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
});

/** Teto de `FinanceBudget.amount` (Decimal(10, 2)). */
const BUDGET_MAX = 99_999_999.99;

/**
 * `PUT orcamentos`: orçamento do mês por categoria das abas. `amount` nulo
 * (ou vazio) = "sem orçamento a partir deste mês". Categoria fora das abas é
 * recusada — a tabela só guarda orçamento de Gastos Variáveis.
 */
export const variableExpenseBudgetsSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  items: z
    .array(
      z.object({
        category: z
          .string()
          .refine((c) => VARIABLE_EXPENSE_CATEGORIES.includes(c), {
            error: "Categoria fora dos Gastos Variáveis",
          }),
        amount: z.preprocess(
          (v) => (v === "" || v == null ? null : toMoney(v)),
          z
            .number()
            .min(0, "O orçamento não pode ser negativo")
            .max(BUDGET_MAX, "Orçamento acima do permitido")
            .nullable(),
        ),
      }),
    )
    .min(1)
    .max(VARIABLE_EXPENSE_CATEGORIES.length)
    .refine(
      (items) => new Set(items.map((i) => i.category)).size === items.length,
      { error: "Categoria repetida" },
    ),
});

export type VariableExpenseBudgetsInput = z.infer<
  typeof variableExpenseBudgetsSchema
>;

export type InvoiceCreateInput = z.infer<typeof createInvoiceSchema>;
export type InvoiceUpdateInput = z.infer<typeof updateInvoiceSchema>;
export type PayInvoiceInput = z.infer<typeof payInvoiceSchema>;
