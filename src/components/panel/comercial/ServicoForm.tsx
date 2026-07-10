"use client";

import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { formatCurrencyValue, formatCurrencyInput } from "@/lib/currency";
import { createServiceSchema } from "@/lib/comercial/validation";
import {
  SERVICE_TYPES,
  SERVICE_TYPE_LABELS,
  RECURRENCES,
  RECURRENCE_LABELS,
  type ServiceType,
  type Recurrence,
  type ServiceDTO,
} from "@/lib/comercial/types";

interface FormValues {
  name: string;
  category: string;
  type: ServiceType;
  recurrence: Recurrence | "";
  minPrice: string;
  idealPrice: string;
  premiumPrice: string;
  priceNote: string;
  description: string;
  active: boolean;
}

const EMPTY: FormValues = {
  name: "",
  category: "",
  type: "RECURRING",
  recurrence: "",
  minPrice: "",
  idealPrice: "",
  premiumPrice: "",
  priceNote: "",
  description: "",
  active: true,
};

function dtoToForm(s: ServiceDTO): FormValues {
  return {
    name: s.name,
    category: s.category ?? "",
    type: s.type,
    recurrence: s.recurrence ?? "",
    minPrice: s.minPrice != null ? formatCurrencyValue(s.minPrice) : "",
    idealPrice: s.idealPrice != null ? formatCurrencyValue(s.idealPrice) : "",
    premiumPrice:
      s.premiumPrice != null ? formatCurrencyValue(s.premiumPrice) : "",
    priceNote: s.priceNote ?? "",
    description: s.description ?? "",
    active: s.active,
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function ServicoForm({
  initial,
  onSuccess,
  onCancel,
}: {
  initial?: ServiceDTO;
  onSuccess: (s: ServiceDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    control,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : EMPTY,
  });
  const isRecurring = watch("type") === "RECURRING";

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const parsed = createServiceSchema.safeParse(values);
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
        isEdit ? `/api/painel/servicos/${initial!.id}` : "/api/painel/servicos",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar serviço");
      onSuccess(json.service);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="name">
          Nome do serviço *
        </label>
        <input
          id="name"
          className={inputCls}
          placeholder="Ex.: Gestão de Redes Sociais"
          {...register("name")}
        />
        {errors.name && (
          <p className="mt-1 text-xs text-red-400">{errors.name.message}</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="category">
            Categoria
          </label>
          <input
            id="category"
            className={inputCls}
            placeholder="tráfego, automação..."
            {...register("category")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="type">
            Tipo
          </label>
          <select id="type" className={inputCls} {...register("type")}>
            {SERVICE_TYPES.map((t) => (
              <option key={t} value={t} className="bg-navy-950">
                {SERVICE_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="recurrence">
            Recorrência
          </label>
          <select
            id="recurrence"
            disabled={!isRecurring}
            className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-45`}
            {...register("recurrence")}
          >
            <option value="" className="bg-navy-950">
              Sem recorrência
            </option>
            {RECURRENCES.map((r) => (
              <option key={r} value={r} className="bg-navy-950">
                {RECURRENCE_LABELS[r]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="priceNote">
            Faixa (texto livre)
          </label>
          <input
            id="priceNote"
            className={inputCls}
            placeholder="Ex.: R$ 700–1.200/mês"
            {...register("priceNote")}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className={labelCls} htmlFor="minPrice">
            Preço mín. (R$)
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-navy-100/40">
              R$
            </span>
            <Controller
              name="minPrice"
              control={control}
              render={({ field }) => (
                <input
                  id="minPrice"
                  type="text"
                  inputMode="decimal"
                  placeholder="0,00"
                  className={`${inputCls} pl-9`}
                  value={field.value}
                  onChange={(e) =>
                    field.onChange(formatCurrencyInput(e.target.value))
                  }
                  onBlur={field.onBlur}
                  ref={field.ref}
                />
              )}
            />
          </div>
          {errors.minPrice && (
            <p className="mt-1 text-xs text-red-400">
              {errors.minPrice.message}
            </p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="idealPrice">
            Preço ideal (R$)
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-navy-100/40">
              R$
            </span>
            <Controller
              name="idealPrice"
              control={control}
              render={({ field }) => (
                <input
                  id="idealPrice"
                  type="text"
                  inputMode="decimal"
                  placeholder="0,00"
                  className={`${inputCls} pl-9`}
                  value={field.value}
                  onChange={(e) =>
                    field.onChange(formatCurrencyInput(e.target.value))
                  }
                  onBlur={field.onBlur}
                  ref={field.ref}
                />
              )}
            />
          </div>
          {errors.idealPrice && (
            <p className="mt-1 text-xs text-red-400">
              {errors.idealPrice.message}
            </p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="premiumPrice">
            Preço premium (R$)
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-navy-100/40">
              R$
            </span>
            <Controller
              name="premiumPrice"
              control={control}
              render={({ field }) => (
                <input
                  id="premiumPrice"
                  type="text"
                  inputMode="decimal"
                  placeholder="0,00"
                  className={`${inputCls} pl-9`}
                  value={field.value}
                  onChange={(e) =>
                    field.onChange(formatCurrencyInput(e.target.value))
                  }
                  onBlur={field.onBlur}
                  ref={field.ref}
                />
              )}
            />
          </div>
          {errors.premiumPrice && (
            <p className="mt-1 text-xs text-red-400">
              {errors.premiumPrice.message}
            </p>
          )}
        </div>
      </div>

      <div>
        <label className={labelCls} htmlFor="description">
          Descrição
        </label>
        <textarea
          id="description"
          rows={2}
          className={`${inputCls} resize-none`}
          placeholder="O que o serviço entrega..."
          {...register("description")}
        />
      </div>

      <label className="flex items-center gap-2 text-sm text-navy-100/70">
        <input
          type="checkbox"
          className="h-4 w-4 accent-orange-500"
          {...register("active")}
        />
        Serviço ativo (aparece no catálogo)
      </label>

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
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Criar serviço"}
        </button>
      </div>
    </form>
  );
}
