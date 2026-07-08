"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { createCouponSchema } from "@/lib/cupons/validation";
import type { CouponDTO } from "@/lib/cupons/types";

interface FormValues {
  code: string;
  description: string;
  discountPercentage: string;
  minSpend: string;
  usageLimit: string;
  validFrom: string;
  validUntil: string;
  active: boolean;
}

const EMPTY: FormValues = {
  code: "",
  description: "",
  discountPercentage: "",
  minSpend: "",
  usageLimit: "",
  validFrom: "",
  validUntil: "",
  active: true,
};

function toDateInput(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

function dtoToForm(c: CouponDTO): FormValues {
  return {
    code: c.code,
    description: c.description ?? "",
    discountPercentage: String(c.discountPercentage),
    minSpend: c.minSpend != null ? String(c.minSpend) : "",
    usageLimit: c.usageLimit != null ? String(c.usageLimit) : "",
    validFrom: toDateInput(c.validFrom),
    validUntil: toDateInput(c.validUntil),
    active: c.active,
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function CouponForm({
  initial,
  onSuccess,
  onCancel,
}: {
  initial?: CouponDTO;
  onSuccess: (c: CouponDTO) => void;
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
    const parsed = createCouponSchema.safeParse(values);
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
        isEdit ? `/api/painel/cupons/${initial!.id}` : "/api/painel/cupons",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar cupom");
      onSuccess(json.coupon);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="code">
            Código *
          </label>
          <input
            id="code"
            className={`${inputCls} uppercase`}
            placeholder="Ex.: SOLAR10"
            {...register("code")}
          />
          {errors.code && (
            <p className="mt-1 text-xs text-red-400">{errors.code.message}</p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="discountPercentage">
            Desconto (%) *
          </label>
          <input
            id="discountPercentage"
            type="number"
            min={1}
            max={100}
            className={inputCls}
            placeholder="Ex.: 10"
            {...register("discountPercentage")}
          />
          {errors.discountPercentage && (
            <p className="mt-1 text-xs text-red-400">
              {errors.discountPercentage.message}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="minSpend">
            Gasto mínimo (R$)
          </label>
          <input
            id="minSpend"
            type="number"
            step="0.01"
            className={inputCls}
            placeholder="Sem mínimo"
            {...register("minSpend")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="usageLimit">
            Limite de uso
          </label>
          <input
            id="usageLimit"
            type="number"
            min={1}
            className={inputCls}
            placeholder="Ilimitado"
            {...register("usageLimit")}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="validFrom">
            Válido a partir de
          </label>
          <input
            id="validFrom"
            type="date"
            className={inputCls}
            {...register("validFrom")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="validUntil">
            Válido até
          </label>
          <input
            id="validUntil"
            type="date"
            className={inputCls}
            {...register("validUntil")}
          />
          {errors.validUntil && (
            <p className="mt-1 text-xs text-red-400">
              {errors.validUntil.message}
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
          placeholder="Ex.: Promoção de lançamento — projetos até 7,5 kWp"
          {...register("description")}
        />
      </div>

      <label className="flex items-center gap-2 text-sm text-navy-100/70">
        <input
          type="checkbox"
          className="h-4 w-4 accent-orange-500"
          {...register("active")}
        />
        Cupom ativo (pode ser usado)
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
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Criar cupom"}
        </button>
      </div>
    </form>
  );
}
