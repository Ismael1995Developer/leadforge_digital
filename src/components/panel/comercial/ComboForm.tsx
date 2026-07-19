"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { AlertTriangle } from "lucide-react";
import { formatCurrencyValue, currencyToNumber } from "@/lib/currency";
import { CurrencyField } from "@/components/panel/shared/CurrencyField";
import { createComboSchema } from "@/lib/comercial/validation";
import {
  COMBO_STATUSES,
  COMBO_STATUS_LABELS,
  RECURRENCES,
  RECURRENCE_LABELS,
  SERVICE_TYPES,
  SERVICE_TYPE_LABELS,
  type ComboStatus,
  type ComboDTO,
  type Recurrence,
  type ServiceType,
} from "@/lib/comercial/types";

interface FormValues {
  name: string;
  audience: string;
  level: string;
  status: ComboStatus;
  type: ServiceType;
  recurrence: Recurrence | "";
  minPrice: string;
  idealPrice: string;
  premiumPrice: string;
  setupPrice: string;
  priceNote: string;
  description: string;
}

const EMPTY: FormValues = {
  name: "",
  audience: "",
  level: "",
  status: "ACTIVE",
  type: "RECURRING",
  recurrence: "MONTHLY",
  minPrice: "",
  idealPrice: "",
  premiumPrice: "",
  setupPrice: "",
  priceNote: "",
  description: "",
};

function dtoToForm(c: ComboDTO): FormValues {
  return {
    name: c.name,
    audience: c.audience ?? "",
    level: c.level ?? "",
    status: c.status,
    type: c.type,
    recurrence: c.recurrence ?? "",
    minPrice: c.minPrice != null ? formatCurrencyValue(c.minPrice) : "",
    idealPrice: c.idealPrice != null ? formatCurrencyValue(c.idealPrice) : "",
    premiumPrice:
      c.premiumPrice != null ? formatCurrencyValue(c.premiumPrice) : "",
    setupPrice: c.setupPrice != null ? formatCurrencyValue(c.setupPrice) : "",
    priceNote: c.priceNote ?? "",
    description: c.description ?? "",
  };
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function ComboForm({
  initial,
  services,
  onSuccess,
  onCancel,
}: {
  initial?: ComboDTO;
  services: { id: string; name: string; minPrice: number | null }[];
  onSuccess: (c: ComboDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  // Map serviceId → quantidade (0/ausente = não selecionado).
  const [quantities, setQuantities] = useState<Map<string, number>>(
    new Map(initial?.services.map((s) => [s.id, s.quantity]) ?? []),
  );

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

  const toggle = (id: string) =>
    setQuantities((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, 1);
      return next;
    });
  const setQty = (id: string, qty: number) =>
    setQuantities((prev) => {
      const next = new Map(prev);
      next.set(id, Math.max(1, qty));
      return next;
    });

  // Piso protegido (§19): soma dos preços mínimos dos itens × quantidade. O
  // combo não deveria ser vendido abaixo disso.
  const minFloor = [...quantities.entries()].reduce((sum, [id, qty]) => {
    const svc = services.find((s) => s.id === id);
    return sum + (svc?.minPrice ?? 0) * qty;
  }, 0);
  const comboMin = watch("minPrice");
  const comboMinNum = comboMin ? currencyToNumber(comboMin) : 0;
  const belowFloor = minFloor > 0 && comboMinNum > 0 && comboMinNum < minFloor;

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const items = [...quantities.entries()].map(([serviceId, quantity]) => ({
      serviceId,
      quantity,
    }));
    const payload = {
      ...values,
      items,
      serviceIds: items.map((i) => i.serviceId),
    };
    const parsed = createComboSchema.safeParse(payload);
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
        isEdit ? `/api/painel/combos/${initial!.id}` : "/api/painel/combos",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar combo");
      onSuccess(json.combo);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="name">
          Nome do combo *
        </label>
        <input
          id="name"
          className={inputCls}
          placeholder="Ex.: Presença Digital"
          {...register("name")}
        />
        {errors.name && (
          <p className="mt-1 text-xs text-red-400">{errors.name.message}</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className={labelCls} htmlFor="audience">
            Público ideal
          </label>
          <input
            id="audience"
            className={inputCls}
            placeholder="beleza, advocacia..."
            {...register("audience")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="level">
            Nível
          </label>
          <input
            id="level"
            className={inputCls}
            placeholder="entrada, completo..."
            {...register("level")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="status">
            Status
          </label>
          <select id="status" className={inputCls} {...register("status")}>
            {COMBO_STATUSES.map((s) => (
              <option key={s} value={s} className="bg-navy-950">
                {COMBO_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="type">
            Tipo de investimento
          </label>
          <select id="type" className={inputCls} {...register("type")}>
            {SERVICE_TYPES.map((type) => (
              <option key={type} value={type} className="bg-navy-950">
                {SERVICE_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>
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
            {RECURRENCES.map((recurrence) => (
              <option
                key={recurrence}
                value={recurrence}
                className="bg-navy-950"
              >
                {RECURRENCE_LABELS[recurrence]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <CurrencyField
          control={control}
          name="minPrice"
          label="Mín. (R$)"
          error={errors.minPrice?.message}
        />
        <CurrencyField
          control={control}
          name="idealPrice"
          label="Ideal (R$)"
          error={errors.idealPrice?.message}
        />
        <CurrencyField
          control={control}
          name="premiumPrice"
          label="Premium (R$)"
          error={errors.premiumPrice?.message}
        />
        <CurrencyField
          control={control}
          name="setupPrice"
          label="Setup (R$)"
          error={errors.setupPrice?.message}
        />
      </div>

      <div>
        <label className={labelCls} htmlFor="priceNote">
          Faixa (texto livre)
        </label>
        <input
          id="priceNote"
          className={inputCls}
          placeholder="Ex.: Mínimo R$ 800; Ideal R$ 1.000; Premium R$ 1.400"
          {...register("priceNote")}
        />
      </div>

      <div>
        <label className={labelCls} htmlFor="description">
          Escopo / Descrição
        </label>
        <textarea
          id="description"
          rows={2}
          className={`${inputCls} resize-none`}
          {...register("description")}
        />
      </div>

      {/* Serviços que compõem o combo */}
      <div>
        <label className={labelCls}>
          Serviços incluídos{" "}
          {quantities.size > 0 && (
            <span className="text-navy-100/40">({quantities.size})</span>
          )}
        </label>
        {services.length === 0 ? (
          <p className="rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/40">
            Nenhum serviço cadastrado ainda. Crie serviços para compor combos.
          </p>
        ) : (
          <div className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-white/10 bg-navy-950/40 p-2">
            {services.map((s) => {
              const checked = quantities.has(s.id);
              return (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 rounded px-2 py-1 text-sm text-navy-100/80 hover:bg-white/5"
                >
                  <label className="flex flex-1 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-orange-500"
                      checked={checked}
                      onChange={() => toggle(s.id)}
                    />
                    {s.name}
                    {s.minPrice != null && (
                      <span className="text-[11px] text-navy-100/30">
                        mín {formatCurrencyValue(s.minPrice)}
                      </span>
                    )}
                  </label>
                  {checked && (
                    <input
                      type="number"
                      min="1"
                      value={quantities.get(s.id) ?? 1}
                      onChange={(e) => setQty(s.id, Number(e.target.value))}
                      className="w-16 rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-center text-xs text-white focus:border-orange-400/60 focus:outline-none"
                      title="Quantidade"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
        {minFloor > 0 && (
          <div
            className={`mt-2 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              belowFloor
                ? "border-red-500/30 bg-red-500/10 text-red-200"
                : "border-white/10 bg-navy-950/40 text-navy-100/50"
            }`}
          >
            {belowFloor && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
            <span>
              Piso protegido (soma dos preços mínimos ×qtd):{" "}
              <b>{formatCurrencyValue(minFloor)}</b>.
              {belowFloor
                ? " O preço mínimo do combo está abaixo do piso — reveja para não vender abaixo do custo dos itens."
                : " O combo não deve ser vendido abaixo disso."}
            </span>
          </div>
        )}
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
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Criar combo"}
        </button>
      </div>
    </form>
  );
}
