"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { createCreditCardSchema } from "@backend/lib/cartoes/validation";
import {
  CREDIT_CARD_BRANDS,
  type CreditCardDTO,
} from "@backend/lib/cartoes/types";

interface FormValues {
  name: string;
  brand: string;
  lastDigits: string;
  closingDay: string;
  dueDay: string;
  active: boolean;
}

const EMPTY: FormValues = {
  name: "",
  brand: "",
  lastDigits: "",
  closingDay: "",
  dueDay: "",
  active: true,
};

function dtoToForm(c: CreditCardDTO): FormValues {
  return {
    name: c.name,
    brand: c.brand ?? "",
    lastDigits: c.lastDigits ?? "",
    closingDay: c.closingDay != null ? String(c.closingDay) : "",
    dueDay: c.dueDay != null ? String(c.dueDay) : "",
    active: c.active,
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function CreditCardForm({
  initial,
  onSuccess,
  onCancel,
}: {
  initial?: CreditCardDTO;
  onSuccess: (c: CreditCardDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : EMPTY,
  });

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const parsed = createCreditCardSchema.safeParse(values);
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
        isEdit ? `/api/painel/cartoes/${initial!.id}` : "/api/painel/cartoes",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar cartão");
      onSuccess(json.card);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="cc-name">
            Nome *
          </label>
          <input
            id="cc-name"
            className={inputCls}
            placeholder="Ex.: Nubank"
            {...register("name")}
          />
          {errors.name && (
            <p className="mt-1 text-xs text-red-400">{errors.name.message}</p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="cc-brand">
            Bandeira
          </label>
          <select id="cc-brand" className={inputCls} {...register("brand")}>
            <option value="" className="bg-navy-950">
              —
            </option>
            {CREDIT_CARD_BRANDS.map((b) => (
              <option key={b} value={b} className="bg-navy-950">
                {b}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className={labelCls} htmlFor="cc-lastDigits">
            Últimos 4 dígitos
          </label>
          <input
            id="cc-lastDigits"
            className={inputCls}
            placeholder="0000"
            maxLength={4}
            {...register("lastDigits")}
          />
          {errors.lastDigits && (
            <p className="mt-1 text-xs text-red-400">
              {errors.lastDigits.message}
            </p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="cc-closingDay">
            Fechamento (1–31)
          </label>
          <input
            id="cc-closingDay"
            type="number"
            min="1"
            max="31"
            className={inputCls}
            {...register("closingDay")}
          />
          {errors.closingDay && (
            <p className="mt-1 text-xs text-red-400">
              {errors.closingDay.message}
            </p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="cc-dueDay">
            Vencimento (1–31)
          </label>
          <input
            id="cc-dueDay"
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

      <label className="flex items-center gap-2 text-sm text-navy-100/70">
        <input
          type="checkbox"
          className="h-4 w-4 accent-orange-500"
          {...register("active")}
        />
        Ativo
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
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Adicionar"}
        </button>
      </div>
    </form>
  );
}
