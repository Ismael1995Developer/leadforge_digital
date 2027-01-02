"use client";

import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { createInvoiceSchema } from "@backend/lib/financeiro/validation";
import {
  INVOICE_TYPES,
  INVOICE_TYPE_LABELS,
  INVOICE_STATUSES,
  INVOICE_STATUS_LABELS,
  INVOICE_LINE_TYPES,
  INVOICE_LINE_TYPE_LABELS,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  type InvoiceType,
  type InvoiceStatus,
  type InvoiceDTO,
} from "@backend/lib/financeiro/types";
import { formatCurrencyValue } from "@backend/lib/currency";
import { fmtDate } from "@backend/lib/financeiro/format";
import { toDateInputValue } from "@backend/lib/shared/dates";
import { CurrencyField } from "@frontend/components/panel/shared/CurrencyField";

interface ClientOption {
  id: string;
  companyName: string;
}
/** Como a série termina (Feature-080). Vazio = sem fim. */
type SeriesEndMode = "" | "date" | "count";

interface FormValues {
  type: InvoiceType;
  description: string;
  amount: string;
  dueDate: string;
  clientId: string;
  status: InvoiceStatus;
  recurring: boolean;
  seriesEnd: SeriesEndMode;
  recurrenceEndDate: string;
  recurrenceMaxOccurrences: string;
  skipThisMonth: boolean;
  missedThisMonth: boolean;
  category: string;
  lineType: string;
  notes: string;
  paidAt: string;
  paidAmount: string;
  paymentMethod: string;
}

const EMPTY: FormValues = {
  type: "RECEIVABLE",
  description: "",
  amount: "",
  dueDate: "",
  clientId: "",
  status: "PENDING",
  recurring: false,
  seriesEnd: "",
  recurrenceEndDate: "",
  recurrenceMaxOccurrences: "",
  skipThisMonth: false,
  missedThisMonth: false,
  category: "",
  lineType: "",
  notes: "",
  paidAt: "",
  paidAmount: "",
  paymentMethod: "",
};

function dtoToForm(i: InvoiceDTO): FormValues {
  return {
    type: i.type,
    description: i.description,
    amount: formatCurrencyValue(i.amount),
    dueDate: i.dueDate.slice(0, 10),
    clientId: i.clientId ?? "",
    status: i.status,
    recurring: i.recurring,
    seriesEnd: i.recurrenceMaxOccurrences
      ? "count"
      : i.recurrenceEndDate
        ? "date"
        : "",
    recurrenceEndDate: i.recurrenceEndDate?.slice(0, 10) ?? "",
    recurrenceMaxOccurrences: i.recurrenceMaxOccurrences
      ? String(i.recurrenceMaxOccurrences)
      : "",
    skipThisMonth: false,
    missedThisMonth: false,
    category: i.category ?? "",
    lineType: i.lineType ?? "",
    notes: i.notes ?? "",
    paidAt: i.paidAt ? i.paidAt.slice(0, 10) : "",
    paidAmount: i.paidAmount != null ? formatCurrencyValue(i.paidAmount) : "",
    paymentMethod: i.paymentMethod ?? "",
  };
}

/** Só o fim escolhido vai ao servidor. "Sem fim" na edição manda `null`, que
 *  tira o fim da série; campo ausente não mexe nele. */
function seriesEndInput(values: FormValues, isEdit: boolean) {
  const none = {
    recurrenceEndDate: undefined,
    recurrenceMaxOccurrences: undefined,
  };
  if (!values.recurring) return none;
  if (values.seriesEnd === "date")
    return { ...none, recurrenceEndDate: values.recurrenceEndDate };
  if (values.seriesEnd === "count")
    return {
      ...none,
      recurrenceMaxOccurrences: values.recurrenceMaxOccurrences,
    };
  return isEdit
    ? { recurrenceEndDate: null, recurrenceMaxOccurrences: null }
    : none;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function InvoiceForm({
  initial,
  defaultType,
  defaultCategory,
  defaultStatus,
  categories = [],
  showClientField = true,
  onSuccess,
  onCancel,
}: {
  initial?: InvoiceDTO;
  defaultType?: InvoiceType;
  /** Categoria já escolhida num lançamento novo (aba de Gastos Variáveis). */
  defaultCategory?: string;
  /** Status de um lançamento novo. `PAID` abre com vencimento e pagamento
   *  hoje — gasto do dia, lançado depois de pago. */
  defaultStatus?: InvoiceStatus;
  /** Sugestões de categoria do espaço ativo (ver SpaceConfig.categories). */
  categories?: string[];
  /** Exibe o vínculo com Cliente (ver SpaceConfig.showClients). Default true. */
  showClientField?: boolean;
  onSuccess: (i: InvoiceDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  // Fatura de fechamento por horas: valor/tipo/cliente/recorrência são o
  // snapshot do fechamento. Os campos saem da tela (os valores originais
  // seguem no formulário) e o servidor recusa mudança de qualquer forma.
  const lockedByRun = Boolean(initial?.billingRunId);
  // Cancelar é ação própria ("Cancelar com motivo"), nunca uma troca de
  // status no formulário — e um cancelado não reabre.
  const isCancelled = initial?.status === "CANCELLED";
  const statusOptions = INVOICE_STATUSES.filter((s) => s !== "CANCELLED");
  // Cancelado preserva os valores: mesmos campos travados da fatura de
  // fechamento (o servidor recusa mudança de qualquer forma).
  const lockedMoney = lockedByRun || isCancelled;
  const [serverError, setServerError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  // Salvou, mas sobraram pendentes depois do novo fim: avisa antes de fechar.
  const [savedWithLeftovers, setSavedWithLeftovers] =
    useState<InvoiceDTO | null>(null);
  // Série do ciclo de vida do cliente: quem a encerra é ele, não uma data.
  const showSeriesEnd = !lockedMoney && !initial?.recurrenceManagedBy;

  // Inclui a categoria atual (legada/de outro espaço) caso não esteja mais
  // entre as sugestões — mesmo padrão de `segment` em ClienteForm.tsx.
  const currentCategory = initial?.category ?? defaultCategory;
  const categoryOptions =
    currentCategory && !categories.includes(currentCategory)
      ? [currentCategory, ...categories]
      : categories;

  function newFormValues(): FormValues {
    const values: FormValues = {
      ...EMPTY,
      type: defaultType ?? "RECEIVABLE",
      category: defaultCategory ?? "",
      status: defaultStatus ?? "PENDING",
    };
    if (defaultStatus === "PAID") {
      const hoje = toDateInputValue(new Date());
      values.dueDate = hoje;
      values.paidAt = hoje;
    }
    return values;
  }

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    getValues,
    watch,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : newFormValues(),
  });

  useEffect(() => {
    if (!showClientField) return;
    fetch("/api/painel/clientes?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.clients && setClients(j.clients))
      .catch(() => {});
  }, [showClientField]);

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const shouldPostpone = values.skipThisMonth || values.missedThisMonth;
    if (isEdit && initial?.type === "PAYABLE" && shouldPostpone) {
      try {
        const res = await fetch(`/api/painel/financeiro/${initial.id}/adiar`, {
          method: "POST",
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Erro ao adiar conta");
        onSuccess(json.invoice);
      } catch (e) {
        setServerError(e instanceof Error ? e.message : "Erro ao adiar conta");
      }
      return;
    }
    if (values.recurring && showSeriesEnd) {
      if (values.seriesEnd === "date" && !values.recurrenceEndDate) {
        setError("recurrenceEndDate", { message: "Informe a data final" });
        return;
      }
      if (values.seriesEnd === "count" && !values.recurrenceMaxOccurrences) {
        setError("recurrenceMaxOccurrences", {
          message: "Informe o número de parcelas",
        });
        return;
      }
    }
    // Cancelado não troca de status. Pagamento só vai junto com o bloco de
    // pagamento à vista: fora dele a edição não mexe no que já foi pago (e
    // voltar um pago para pendente desfaz a baixa no servidor).
    const status = isCancelled ? undefined : values.status;
    const withPayment = paymentBlockFor(status);
    const parsed = createInvoiceSchema.safeParse({
      ...values,
      ...(showSeriesEnd
        ? seriesEndInput(values, isEdit)
        : {
            recurrenceEndDate: undefined,
            recurrenceMaxOccurrences: undefined,
          }),
      status,
      paidAt: withPayment ? values.paidAt : "",
      paidAmount: withPayment ? values.paidAmount : "",
      paymentMethod: withPayment ? values.paymentMethod : "",
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === "string" && key in EMPTY) {
          setError(key as keyof FormValues, { message: issue.message });
        }
      }
      return;
    }
    try {
      const res = await fetch(
        isEdit
          ? `/api/painel/financeiro/${initial!.id}`
          : "/api/painel/financeiro",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar lançamento");
      if (json.invoice?.occurrencesAfterEnd) {
        setSavedWithLeftovers(json.invoice);
        return;
      }
      onSuccess(json.invoice);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  const showPostponeOptions =
    isEdit && initial?.type === "PAYABLE" && initial.status !== "CANCELLED";
  const skipThisMonth = watch("skipThisMonth");
  const missedThisMonth = watch("missedThisMonth");
  const watchedStatus = watch("status");
  const watchedRecurring = watch("recurring");
  const watchedSeriesEnd = watch("seriesEnd");

  /** Bloco "Pagamento": pago, ou pendente que já é parcial. */
  function paymentBlockFor(status: InvoiceStatus | undefined): boolean {
    if (!status || isCancelled) return false;
    return status === "PAID" || (status === "PENDING" && !!initial?.partial);
  }
  const showPayment = paymentBlockFor(watchedStatus);

  if (savedWithLeftovers) {
    const n = savedWithLeftovers.occurrencesAfterEnd ?? 0;
    return (
      <div role="status" className="space-y-4 text-sm text-navy-100/70">
        <p>
          Fim da série salvo.{" "}
          {n === 1
            ? "1 lançamento pendente já existia depois dessa data e continua na lista."
            : `${n} lançamentos pendentes já existiam depois dessa data e continuam na lista.`}{" "}
          Se não forem mais necessários, cancele cada um com motivo.
        </p>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => onSuccess(savedWithLeftovers)}
            className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg"
          >
            Entendi
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      {isCancelled && initial && (
        <div className="rounded-lg border border-white/10 bg-white/5 p-3 text-xs text-navy-100/70">
          <p className="font-medium text-white">
            Cancelado
            {initial.cancelledAt ? ` em ${fmtDate(initial.cancelledAt)}` : ""}
            {` — ${INVOICE_TYPE_LABELS[initial.type]} de R$ ${formatCurrencyValue(initial.amount)}`}
          </p>
          <p className="mt-1">
            Motivo: {initial.cancelReason ?? "não registrado"}. O lançamento
            fica no histórico, com valores e datas de pagamento, e não conta nos
            totais.
          </p>
        </div>
      )}
      {lockedByRun && initial && (
        <div className="rounded-lg border border-cyan-400/20 bg-cyan-500/5 p-3 text-xs text-cyan-100/80">
          <p className="font-medium text-cyan-200">
            Gerada por fechamento por horas
          </p>
          <p className="mt-1">
            {INVOICE_TYPE_LABELS[initial.type]} de R${" "}
            {formatCurrencyValue(initial.amount)}
            {initial.clientName ? ` — ${initial.clientName}` : ""}. Valor, tipo,
            cliente e recorrência vêm do fechamento congelado e não são
            editáveis aqui. Para desfazer, use “Estornar” em Faturamento por
            horas.
          </p>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {!lockedMoney && (
          <div>
            <label className={labelCls} htmlFor="type">
              Tipo
            </label>
            <select id="type" className={inputCls} {...register("type")}>
              {INVOICE_TYPES.map((t) => (
                <option key={t} value={t} className="bg-navy-950">
                  {INVOICE_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
        )}
        {!isCancelled && (
          <div>
            <label className={labelCls} htmlFor="status">
              Status
            </label>
            <select
              id="status"
              className={inputCls}
              {...register("status", {
                onChange: (e) => {
                  if (e.target.value === "PAID" && !getValues("paidAt")) {
                    setValue("paidAt", toDateInputValue(new Date()));
                  }
                },
              })}
            >
              {statusOptions.map((s) => (
                <option key={s} value={s} className="bg-navy-950">
                  {INVOICE_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div>
        <label className={labelCls} htmlFor="description">
          Descrição *
        </label>
        <input
          id="description"
          className={inputCls}
          placeholder="Ex.: Mensalidade — Salão da Ana"
          {...register("description")}
        />
        {errors.description && (
          <p className="mt-1 text-xs text-red-400">
            {errors.description.message}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {!lockedMoney && (
          <CurrencyField
            control={control}
            name="amount"
            label="Valor (R$)"
            required
            error={errors.amount?.message}
          />
        )}
        <div>
          <label className={labelCls} htmlFor="dueDate">
            Vencimento *
          </label>
          <input
            id="dueDate"
            type="date"
            className={inputCls}
            readOnly={isCancelled}
            {...register("dueDate")}
          />
          {errors.dueDate && (
            <p className="mt-1 text-xs text-red-400">
              {errors.dueDate.message}
            </p>
          )}
        </div>
      </div>

      {showPayment && (
        <div className="rounded-lg border border-emerald-400/20 bg-emerald-500/5 p-3">
          <p className="mb-2 text-xs font-medium text-emerald-200">Pagamento</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className={labelCls} htmlFor="paidAt">
                Data do pagamento
              </label>
              <input
                id="paidAt"
                type="date"
                className={inputCls}
                {...register("paidAt")}
              />
              {errors.paidAt && (
                <p className="mt-1 text-xs text-red-400">
                  {errors.paidAt.message}
                </p>
              )}
            </div>
            <CurrencyField
              control={control}
              name="paidAmount"
              label="Valor pago"
              placeholder={watchedStatus === "PAID" ? "vazio = total" : "0,00"}
              error={errors.paidAmount?.message}
            />
            <div>
              <label className={labelCls} htmlFor="paymentMethod">
                Forma de pagamento
              </label>
              <select
                id="paymentMethod"
                className={inputCls}
                {...register("paymentMethod")}
              >
                <option value="" className="bg-navy-950">
                  Não informada
                </option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m} className="bg-navy-950">
                    {PAYMENT_METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {watchedStatus === "PENDING" && (
            <p className="mt-2 text-xs text-navy-100/50">
              Pago em parte: o saldo continua em aberto. Para registrar mais um
              pagamento, use o botão “Pago” na lista.
            </p>
          )}
        </div>
      )}

      {showClientField && !lockedMoney && (
        <div>
          <label className={labelCls} htmlFor="clientId">
            Cliente
          </label>
          <Controller
            control={control}
            name="clientId"
            render={({ field }) => (
              <select id="clientId" className={inputCls} {...field}>
                <option value="" className="bg-navy-950">
                  Sem cliente vinculado
                </option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id} className="bg-navy-950">
                    {c.companyName}
                  </option>
                ))}
              </select>
            )}
          />
        </div>
      )}

      {categoryOptions.length > 0 && (
        <div>
          <label className={labelCls} htmlFor="category">
            Categoria
          </label>
          <select id="category" className={inputCls} {...register("category")}>
            <option value="" className="bg-navy-950">
              Sem categoria
            </option>
            {categoryOptions.map((c) => (
              <option key={c} value={c} className="bg-navy-950">
                {c}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label className={labelCls} htmlFor="lineType">
          Tipo de linha
        </label>
        <select id="lineType" className={inputCls} {...register("lineType")}>
          <option value="" className="bg-navy-950">
            Genérico (sem classificação)
          </option>
          {INVOICE_LINE_TYPES.map((lt) => (
            <option key={lt} value={lt} className="bg-navy-950">
              {INVOICE_LINE_TYPE_LABELS[lt]}
            </option>
          ))}
        </select>
      </div>

      {!lockedMoney && (
        <label className="flex items-center gap-2 text-sm text-navy-100/70">
          <input
            type="checkbox"
            className="h-4 w-4 accent-orange-500"
            {...register("recurring")}
          />
          Cobrança recorrente
        </label>
      )}

      {showSeriesEnd && watchedRecurring && (
        <div className="rounded-lg border border-white/10 bg-white/5 p-3">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="seriesEnd">
                Fim da série
              </label>
              <select
                id="seriesEnd"
                className={inputCls}
                {...register("seriesEnd")}
              >
                <option value="" className="bg-navy-950">
                  Sem fim
                </option>
                <option value="date" className="bg-navy-950">
                  Termina em uma data
                </option>
                <option value="count" className="bg-navy-950">
                  Número de parcelas
                </option>
              </select>
            </div>
            {watchedSeriesEnd === "date" && (
              <div>
                <label className={labelCls} htmlFor="recurrenceEndDate">
                  Último vencimento até
                </label>
                <input
                  id="recurrenceEndDate"
                  type="date"
                  className={inputCls}
                  {...register("recurrenceEndDate")}
                />
                {errors.recurrenceEndDate && (
                  <p className="mt-1 text-xs text-red-400">
                    {errors.recurrenceEndDate.message}
                  </p>
                )}
              </div>
            )}
            {watchedSeriesEnd === "count" && (
              <div>
                <label className={labelCls} htmlFor="recurrenceMaxOccurrences">
                  Parcelas, contando a primeira
                </label>
                <input
                  id="recurrenceMaxOccurrences"
                  type="number"
                  min={2}
                  max={360}
                  step={1}
                  className={inputCls}
                  {...register("recurrenceMaxOccurrences")}
                />
                {errors.recurrenceMaxOccurrences && (
                  <p className="mt-1 text-xs text-red-400">
                    {errors.recurrenceMaxOccurrences.message}
                  </p>
                )}
              </div>
            )}
          </div>
          {isEdit && initial?.recurring && (
            <p className="mt-2 text-xs text-navy-100/50">
              O fim vale para a série inteira, não só para este lançamento.
            </p>
          )}
        </div>
      )}

      {showPostponeOptions && (
        <div className="rounded-lg border border-orange-400/20 bg-orange-500/5 p-3">
          <p className="mb-2 text-xs font-medium text-orange-200">
            Adiar esta conta
          </p>
          <div className="space-y-2">
            <label className="flex items-start gap-2 text-sm text-navy-100/70">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-orange-500"
                {...register("skipThisMonth", {
                  onChange: (e) => {
                    if (e.target.checked) setValue("missedThisMonth", false);
                  },
                })}
              />
              <span>
                Conta não vai ser paga este mês
                {skipThisMonth && (
                  <span className="block text-xs text-navy-100/40">
                    Ao salvar, o vencimento vai para o próximo mês.
                  </span>
                )}
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm text-navy-100/70">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-orange-500"
                {...register("missedThisMonth", {
                  onChange: (e) => {
                    if (e.target.checked) setValue("skipThisMonth", false);
                  },
                })}
              />
              <span>
                Conta não foi paga este mês
                {missedThisMonth && (
                  <span className="block text-xs text-navy-100/40">
                    Ao salvar, ela volta para pendente no próximo mês.
                  </span>
                )}
              </span>
            </label>
          </div>
        </div>
      )}

      <div>
        <label className={labelCls} htmlFor="notes">
          Observações
        </label>
        <textarea
          id="notes"
          rows={2}
          className={`${inputCls} resize-none`}
          {...register("notes")}
        />
      </div>

      {serverError && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {serverError}
        </p>
      )}

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Lançar"}
        </button>
      </div>
    </form>
  );
}
