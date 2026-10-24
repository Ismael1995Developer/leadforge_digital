"use client";

import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { createToolSchema } from "@backend/lib/ferramentas/validation";
import {
  TOOL_CYCLES,
  TOOL_CYCLE_LABELS,
  TOOL_CATEGORIES,
  type ToolCycle,
  type ToolDTO,
} from "@backend/lib/ferramentas/types";
import { CurrencyField } from "@frontend/components/panel/shared/CurrencyField";
import { formatCurrencyValue } from "@backend/lib/currency";

interface ClientOption {
  id: string;
  companyName: string;
}
interface CreditCardOption {
  id: string;
  name: string;
}
interface FormValues {
  name: string;
  category: string;
  cost: string;
  cycle: ToolCycle;
  dueDay: string;
  clientId: string;
  creditCardId: string;
  active: boolean;
  notes: string;
}

const EMPTY: FormValues = {
  name: "",
  category: "",
  cost: "",
  cycle: "MONTHLY",
  dueDay: "",
  clientId: "",
  creditCardId: "",
  active: true,
  notes: "",
};

function dtoToForm(t: ToolDTO): FormValues {
  return {
    name: t.name,
    category: t.category ?? "",
    cost: formatCurrencyValue(t.cost),
    cycle: t.cycle,
    dueDay: t.dueDay != null ? String(t.dueDay) : "",
    clientId: t.clientId ?? "",
    creditCardId: t.creditCardId ?? "",
    active: t.active,
    notes: t.notes ?? "",
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function ToolForm({
  initial,
  categories,
  creditCards,
  onSuccess,
  onCancel,
}: {
  initial?: ToolDTO;
  /** Categorias do espaço ativo (space.categories) — substitui a lista fixa
   *  TOOL_CATEGORIES quando presente, pra bater com o Financeiro. */
  categories?: string[];
  /** Cartões cadastrados (espaço Particular) — omitido em espaços sem
   *  showCreditCards, aí o campo nem aparece. */
  creditCards?: CreditCardOption[];
  onSuccess: (t: ToolDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);

  const baseCategories = categories ?? TOOL_CATEGORIES;
  const categoryOptions =
    initial?.category && !baseCategories.includes(initial.category)
      ? [initial.category, ...baseCategories]
      : baseCategories;

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : EMPTY,
  });

  useEffect(() => {
    fetch("/api/painel/clientes?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.clients && setClients(j.clients))
      .catch(() => {});
  }, []);

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const parsed = createToolSchema.safeParse(values);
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
          ? `/api/painel/ferramentas/${initial!.id}`
          : "/api/painel/ferramentas",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar ferramenta");
      onSuccess(json.tool);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="name">
            Nome *
          </label>
          <input
            id="name"
            className={inputCls}
            placeholder="Ex.: Canva Pro"
            {...register("name")}
          />
          {errors.name && (
            <p className="mt-1 text-xs text-red-400">{errors.name.message}</p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="category">
            Categoria
          </label>
          <select id="category" className={inputCls} {...register("category")}>
            <option value="" className="bg-navy-950">
              —
            </option>
            {categoryOptions.map((c) => (
              <option key={c} value={c} className="bg-navy-950">
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <CurrencyField
          control={control}
          name="cost"
          label="Custo (R$)"
          required
          error={errors.cost?.message}
        />
        <div>
          <label className={labelCls} htmlFor="cycle">
            Ciclo
          </label>
          <select id="cycle" className={inputCls} {...register("cycle")}>
            {TOOL_CYCLES.map((c) => (
              <option key={c} value={c} className="bg-navy-950">
                {TOOL_CYCLE_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="dueDay">
            Dia venc. (1–31)
          </label>
          <input
            id="dueDay"
            type="number"
            min="1"
            max="31"
            className={inputCls}
            {...register("dueDay")}
          />
          {errors.dueDay && (
            <p className="mt-1 text-xs text-red-400">{errors.dueDay.message}</p>
          )}
        </div>
      </div>

      <div>
        <label className={labelCls} htmlFor="clientId">
          Repassada a um cliente
        </label>
        <Controller
          control={control}
          name="clientId"
          render={({ field }) => (
            <select id="clientId" className={inputCls} {...field}>
              <option value="" className="bg-navy-950">
                Não (custo interno)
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

      {creditCards && (
        <div>
          <label className={labelCls} htmlFor="creditCardId">
            Cartão de crédito
          </label>
          <select
            id="creditCardId"
            className={inputCls}
            {...register("creditCardId")}
          >
            <option value="" className="bg-navy-950">
              — não vinculado —
            </option>
            {creditCards.map((c) => (
              <option key={c.id} value={c.id} className="bg-navy-950">
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <label className="flex items-center gap-2 text-sm text-navy-100/70">
        <input
          type="checkbox"
          className="h-4 w-4 accent-orange-500"
          {...register("active")}
        />
        Ativa (conta no custo mensal)
      </label>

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
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Adicionar"}
        </button>
      </div>
    </form>
  );
}
