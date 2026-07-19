"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { formatCurrencyValue } from "@/lib/currency";
import { CurrencyField } from "@/components/panel/shared/CurrencyField";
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
import {
  BILLING_TYPES,
  BILLING_TYPE_LABELS,
  type BillingType,
} from "@/lib/precifica/catalogo-types";

interface OptionRef {
  id: string;
  name: string;
}
interface PrecificaOptions {
  technicalAreas: OptionRef[];
  complexityProfiles: OptionRef[];
  slaProfiles: OptionRef[];
  serviceCategories: OptionRef[];
}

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
  // ---- Precifica Fase 2 (motor, opcional) ----
  categoryId: string;
  technicalAreaId: string;
  complexityId: string;
  slaId: string;
  billingType: BillingType | "";
  defaultHours: string;
  standardDeliveryDays: string;
  minimumDeliveryDays: string;
  includedRevisions: string;
  directCosts: string;
  internalDescription: string;
  commercialDescription: string;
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
  categoryId: "",
  technicalAreaId: "",
  complexityId: "",
  slaId: "",
  billingType: "",
  defaultHours: "",
  standardDeliveryDays: "",
  minimumDeliveryDays: "",
  includedRevisions: "",
  directCosts: "",
  internalDescription: "",
  commercialDescription: "",
};

function dtoToForm(s: ServiceDTO): FormValues {
  const numStr = (n: number | null) => (n != null ? String(n) : "");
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
    categoryId: s.categoryId ?? "",
    technicalAreaId: s.technicalAreaId ?? "",
    complexityId: s.complexityId ?? "",
    slaId: s.slaId ?? "",
    billingType: s.billingType ?? "",
    defaultHours: numStr(s.defaultHours),
    standardDeliveryDays: numStr(s.standardDeliveryDays),
    minimumDeliveryDays: numStr(s.minimumDeliveryDays),
    includedRevisions: numStr(s.includedRevisions),
    directCosts:
      s.directCosts != null ? formatCurrencyValue(s.directCosts) : "",
    internalDescription: s.internalDescription ?? "",
    commercialDescription: s.commercialDescription ?? "",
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
  const [options, setOptions] = useState<PrecificaOptions | null>(null);
  const [showEngine, setShowEngine] = useState(false);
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

  useEffect(() => {
    fetch("/api/painel/precifica/opcoes")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setOptions(j))
      .catch(() => {});
    // Abre a seção do motor já expandida se o serviço editado usa algum campo.
    if (
      initial &&
      (initial.technicalAreaId ||
        initial.defaultHours != null ||
        initial.complexityId ||
        initial.billingType)
    ) {
      setShowEngine(true);
    }
  }, [initial]);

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
        <CurrencyField
          control={control}
          name="minPrice"
          label="Preço mín. (R$)"
          error={errors.minPrice?.message}
        />
        <CurrencyField
          control={control}
          name="idealPrice"
          label="Preço ideal (R$)"
          error={errors.idealPrice?.message}
        />
        <CurrencyField
          control={control}
          name="premiumPrice"
          label="Preço premium (R$)"
          error={errors.premiumPrice?.message}
        />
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

      {/* ---- Precificação (motor de cálculo) — opcional ---- */}
      <div className="rounded-xl border border-white/10 bg-white/5">
        <button
          type="button"
          onClick={() => setShowEngine((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-white"
        >
          <span>
            Precificação pelo motor{" "}
            <span className="text-[11px] font-normal text-navy-100/40">
              (opcional — sem isso, usa o preço manual acima)
            </span>
          </span>
          <span className="text-navy-100/50">{showEngine ? "−" : "+"}</span>
        </button>
        {showEngine && (
          <div className="space-y-4 border-t border-white/10 p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="categoryId">
                  Categoria de serviço
                </label>
                <select
                  id="categoryId"
                  className={inputCls}
                  {...register("categoryId")}
                >
                  <option value="" className="bg-navy-950">
                    —
                  </option>
                  {options?.serviceCategories.map((o) => (
                    <option key={o.id} value={o.id} className="bg-navy-950">
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="technicalAreaId">
                  Área técnica principal
                </label>
                <select
                  id="technicalAreaId"
                  className={inputCls}
                  {...register("technicalAreaId")}
                >
                  <option value="" className="bg-navy-950">
                    —
                  </option>
                  {options?.technicalAreas.map((o) => (
                    <option key={o.id} value={o.id} className="bg-navy-950">
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className={labelCls} htmlFor="billingType">
                  Tipo de cobrança
                </label>
                <select
                  id="billingType"
                  className={inputCls}
                  {...register("billingType")}
                >
                  <option value="" className="bg-navy-950">
                    —
                  </option>
                  {BILLING_TYPES.map((b) => (
                    <option key={b} value={b} className="bg-navy-950">
                      {BILLING_TYPE_LABELS[b]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="complexityId">
                  Complexidade padrão
                </label>
                <select
                  id="complexityId"
                  className={inputCls}
                  {...register("complexityId")}
                >
                  <option value="" className="bg-navy-950">
                    —
                  </option>
                  {options?.complexityProfiles.map((o) => (
                    <option key={o.id} value={o.id} className="bg-navy-950">
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="slaId">
                  SLA padrão
                </label>
                <select id="slaId" className={inputCls} {...register("slaId")}>
                  <option value="" className="bg-navy-950">
                    —
                  </option>
                  {options?.slaProfiles.map((o) => (
                    <option key={o.id} value={o.id} className="bg-navy-950">
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <label className={labelCls} htmlFor="defaultHours">
                  Horas estimadas
                </label>
                <input
                  id="defaultHours"
                  type="number"
                  step="0.5"
                  min="0"
                  className={inputCls}
                  placeholder="0"
                  {...register("defaultHours")}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="standardDeliveryDays">
                  Prazo padrão (dias)
                </label>
                <input
                  id="standardDeliveryDays"
                  type="number"
                  min="0"
                  className={inputCls}
                  placeholder="7"
                  {...register("standardDeliveryDays")}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="minimumDeliveryDays">
                  Prazo mínimo (dias)
                </label>
                <input
                  id="minimumDeliveryDays"
                  type="number"
                  min="0"
                  className={inputCls}
                  placeholder="1"
                  {...register("minimumDeliveryDays")}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="includedRevisions">
                  Alterações incluídas
                </label>
                <input
                  id="includedRevisions"
                  type="number"
                  min="0"
                  className={inputCls}
                  placeholder="2"
                  {...register("includedRevisions")}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <CurrencyField
                control={control}
                name="directCosts"
                label="Custos diretos padrão (R$)"
                error={errors.directCosts?.message}
              />
            </div>

            <div>
              <label className={labelCls} htmlFor="commercialDescription">
                Descrição comercial (vai para a proposta)
              </label>
              <textarea
                id="commercialDescription"
                rows={2}
                className={`${inputCls} resize-none`}
                placeholder="Texto voltado ao cliente..."
                {...register("commercialDescription")}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="internalDescription">
                Descrição interna (não aparece na proposta)
              </label>
              <textarea
                id="internalDescription"
                rows={2}
                className={`${inputCls} resize-none`}
                placeholder="Anotações internas, escopo técnico..."
                {...register("internalDescription")}
              />
            </div>
          </div>
        )}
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
