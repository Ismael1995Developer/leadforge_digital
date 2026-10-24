"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { AlertTriangle, Layers, Search } from "lucide-react";
import { formatCurrencyValue, currencyToNumber } from "@backend/lib/currency";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { createComboSchema } from "@backend/lib/comercial/validation";
import {
  COMBO_STATUSES,
  COMBO_STATUS_LABELS,
  COMBO_DISCOUNT_TYPES,
  COMBO_DISCOUNT_TYPE_LABELS,
  RECURRENCES,
  RECURRENCE_LABELS,
  SERVICE_TYPES,
  SERVICE_TYPE_LABELS,
  type ComboStatus,
  type ComboDTO,
  type ComboDiscountType,
  type Recurrence,
  type ServiceType,
} from "@backend/lib/comercial/types";
import {
  ExternalAddonLinksField,
  fromExternalAddonLinkDTO,
  type ExternalAddonLinkValue,
} from "./ExternalAddonLinksField";

interface FormValues {
  name: string;
  audience: string;
  level: string;
  status: ComboStatus;
  type: ServiceType;
  recurrence: Recurrence | "";
  idealPrice: string; // override manual (padrão: calculado)
  priceNote: string;
  description: string;
  discountType: ComboDiscountType;
  discountPercent: string; // "10" = 10%
  discountFixed: string; // moeda mascarada
}

const EMPTY: FormValues = {
  name: "",
  audience: "",
  level: "",
  status: "ACTIVE",
  type: "RECURRING",
  recurrence: "MONTHLY",
  idealPrice: "",
  priceNote: "",
  description: "",
  discountType: "NONE",
  discountPercent: "",
  discountFixed: "",
};

function dtoToForm(c: ComboDTO): FormValues {
  return {
    name: c.name,
    audience: c.audience ?? "",
    level: c.level ?? "",
    status: c.status,
    type: c.type,
    recurrence: c.recurrence ?? "",
    idealPrice: c.idealPrice != null ? formatCurrencyValue(c.idealPrice) : "",
    priceNote: c.priceNote ?? "",
    description: c.description ?? "",
    discountType: c.discountType,
    discountPercent:
      c.discountType === "PERCENT" && c.discountValue != null
        ? String(Math.round(c.discountValue * 10000) / 100)
        : "",
    discountFixed:
      c.discountType === "FIXED" && c.discountValue != null
        ? formatCurrencyValue(c.discountValue)
        : "",
  };
}

interface ComboPricing {
  minPrice: number;
  idealPrice: number;
  premiumPrice: number;
  setupPrice: number;
  floorPrice: number;
  discountAmount: number;
  finalPrice: number;
  requiresApproval: boolean;
}
interface ConsolidatableGroup {
  name: string;
  occurrences: number;
  serviceIds: string[];
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const readOnlyCls =
  "flex h-[38px] w-full items-center rounded-lg border border-white/5 bg-navy-950/30 px-3 text-sm text-navy-100/70";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

/** Opções de ordenação da lista de serviços incluíveis no combo. */
const COMBO_SVC_SORTS: { value: string; label: string }[] = [
  { value: "name-asc", label: "Nome (A-Z)" },
  { value: "name-desc", label: "Nome (Z-A)" },
  { value: "price-asc", label: "Menor preço" },
  { value: "price-desc", label: "Maior preço" },
];

export function ComboForm({
  initial,
  services,
  onSuccess,
  onCancel,
}: {
  initial?: ComboDTO;
  services: {
    id: string;
    name: string;
    minPrice: number | null;
    category?: string;
  }[];
  onSuccess: (c: ComboDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  // Map serviceId → quantidade (0/ausente = não selecionado).
  const [quantities, setQuantities] = useState<Map<string, number>>(
    new Map(initial?.services.map((s) => [s.id, s.quantity]) ?? []),
  );
  const [externalAddons, setExternalAddons] = useState<
    ExternalAddonLinkValue[]
  >(() => initial?.externalAddons.map(fromExternalAddonLinkDTO) ?? []);
  // Filtro/ordem da lista de serviços incluíveis (catálogo grande — 200+).
  const [svcSearch, setSvcSearch] = useState("");
  const [svcCategory, setSvcCategory] = useState("");
  const [svcSort, setSvcSort] = useState("name-asc");

  const svcCategoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of services) if (s.category) set.add(s.category);
    return [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [services]);

  const visibleServices = useMemo(() => {
    const q = svcSearch.trim().toLowerCase();
    const filtered = services.filter((s) => {
      if (q && !s.name.toLowerCase().includes(q)) return false;
      if (svcCategory && s.category !== svcCategory) return false;
      return true;
    });
    const [key, dir] = svcSort.split("-");
    const mult = dir === "desc" ? -1 : 1;
    return [...filtered].sort((a, b) => {
      if (key === "price") {
        return ((a.minPrice ?? 0) - (b.minPrice ?? 0)) * mult;
      }
      return a.name.localeCompare(b.name, "pt-BR") * mult;
    });
  }, [services, svcSearch, svcCategory, svcSort]);

  const [overridingPrice, setOverridingPrice] = useState(false);
  const [pricing, setPricing] = useState<ComboPricing | null>(null);
  const [pricingLoading, setPricingLoading] = useState(false);
  const [consolidatable, setConsolidatable] = useState<ConsolidatableGroup[]>(
    [],
  );
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const {
    register,
    handleSubmit,
    setError,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : EMPTY,
  });
  const isRecurring = watch("type") === "RECURRING";
  const watchedDiscountType = watch("discountType");
  const watchedDiscountPercent = watch("discountPercent");
  const watchedDiscountFixed = watch("discountFixed");
  const watchedIdealPrice = watch("idealPrice");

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

  const quantitiesKey = JSON.stringify([...quantities.entries()].sort());
  const externalAddonsKey = JSON.stringify(externalAddons);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const items = [...quantities.entries()].map(([serviceId, quantity]) => ({
      serviceId,
      quantity,
    }));
    const selectedExternalAddons = JSON.parse(
      externalAddonsKey,
    ) as ExternalAddonLinkValue[];
    if (items.length === 0) {
      setPricing(null);
      setConsolidatable([]);
      return;
    }

    setPricingLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const discountValue =
          watchedDiscountType === "PERCENT"
            ? watchedDiscountPercent
              ? Number(watchedDiscountPercent.replace(",", ".")) / 100
              : undefined
            : watchedDiscountType === "FIXED"
              ? watchedDiscountFixed
                ? currencyToNumber(watchedDiscountFixed)
                : undefined
              : undefined;
        const res = await fetch("/api/painel/precifica/combos/simular", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items,
            discountType: watchedDiscountType,
            discountValue,
            externalAddons: selectedExternalAddons,
          }),
        });
        if (!res.ok) throw new Error();
        const json = await res.json();
        setPricing(json.pricing);
        setConsolidatable(json.consolidatable ?? []);
        if (!overridingPrice) {
          setValue("idealPrice", formatCurrencyValue(json.pricing.finalPrice));
        }
      } catch {
        setPricing(null);
      } finally {
        setPricingLoading(false);
      }
    }, 500);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    quantitiesKey,
    externalAddonsKey,
    watchedDiscountType,
    watchedDiscountPercent,
    watchedDiscountFixed,
    overridingPrice,
    setValue,
  ]);

  const toggleOverride = () => {
    if (overridingPrice && pricing) {
      setValue("idealPrice", formatCurrencyValue(pricing.finalPrice));
    }
    setOverridingPrice((v) => !v);
  };

  const typedIdealPrice = watchedIdealPrice
    ? currencyToNumber(watchedIdealPrice)
    : 0;
  const belowFloor = Boolean(
    pricing && typedIdealPrice > 0 && typedIdealPrice < pricing.floorPrice,
  );

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const items = [...quantities.entries()].map(([serviceId, quantity]) => ({
      serviceId,
      quantity,
    }));
    const discountValue =
      values.discountType === "PERCENT"
        ? values.discountPercent
          ? Number(values.discountPercent.replace(",", ".")) / 100
          : undefined
        : values.discountType === "FIXED"
          ? values.discountFixed
            ? currencyToNumber(values.discountFixed)
            : undefined
          : undefined;
    const payload = {
      name: values.name,
      audience: values.audience,
      level: values.level,
      status: values.status,
      type: values.type,
      recurrence: values.recurrence,
      priceNote: values.priceNote,
      description: values.description,
      discountType: values.discountType,
      discountValue,
      autoPricing: !overridingPrice,
      ...(overridingPrice ? { idealPrice: values.idealPrice } : {}),
      items,
      serviceIds: items.map((i) => i.serviceId),
      externalAddons: externalAddons.map((link) => ({
        externalAddonId: link.externalAddonId,
        saleMode: link.saleMode,
        quantity: link.quantity,
      })),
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

      {/* ---- Preços — somados automaticamente a partir dos itens (§11) ---- */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div>
          <label className={labelCls}>Mín. (R$)</label>
          <div className={readOnlyCls}>
            {pricing
              ? brl.format(pricing.minPrice)
              : pricingLoading
                ? "Calculando..."
                : "—"}
          </div>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className={labelCls}>Preço comercial (R$)</label>
            <button
              type="button"
              onClick={toggleOverride}
              className="text-[11px] font-medium text-orange-300 hover:text-orange-200"
            >
              {overridingPrice ? "Usar calculado" : "Ajustar"}
            </button>
          </div>
          {overridingPrice ? (
            <CurrencyInput
              value={watchedIdealPrice}
              onChange={(v) => setValue("idealPrice", v)}
            />
          ) : (
            <div className={readOnlyCls}>
              {pricing
                ? brl.format(pricing.finalPrice)
                : pricingLoading
                  ? "Calculando..."
                  : "—"}
            </div>
          )}
        </div>
        <div>
          <label className={labelCls}>Premium (R$)</label>
          <div className={readOnlyCls}>
            {pricing
              ? brl.format(pricing.premiumPrice)
              : pricingLoading
                ? "Calculando..."
                : "—"}
          </div>
        </div>
        <div>
          <label className={labelCls}>Setup (R$)</label>
          <div className={readOnlyCls}>
            {pricing
              ? brl.format(pricing.setupPrice)
              : pricingLoading
                ? "Calculando..."
                : "—"}
          </div>
          <p className="mt-1 text-[11px] text-navy-100/30">
            Soma dos itens avulsos (implantação única)
          </p>
        </div>
      </div>

      {/* ---- Desconto do combo (§11), com piso protegido ---- */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="discountType">
            Desconto
          </label>
          <select
            id="discountType"
            className={inputCls}
            {...register("discountType")}
          >
            {COMBO_DISCOUNT_TYPES.map((d) => (
              <option key={d} value={d} className="bg-navy-950">
                {COMBO_DISCOUNT_TYPE_LABELS[d]}
              </option>
            ))}
          </select>
        </div>
        {watchedDiscountType === "PERCENT" && (
          <div>
            <label className={labelCls} htmlFor="discountPercent">
              Percentual (%)
            </label>
            <input
              id="discountPercent"
              type="number"
              step="1"
              min="0"
              max="100"
              className={inputCls}
              placeholder="10"
              {...register("discountPercent")}
            />
          </div>
        )}
        {watchedDiscountType === "FIXED" && (
          <div>
            <label className={labelCls}>Valor do desconto (R$)</label>
            <CurrencyInput
              value={watchedDiscountFixed}
              onChange={(v) => setValue("discountFixed", v)}
            />
          </div>
        )}
      </div>
      {pricing && pricing.discountAmount > 0 && (
        <p
          className={`text-[11px] ${
            pricing.requiresApproval ? "text-red-400" : "text-navy-100/40"
          }`}
        >
          Desconto de {brl.format(pricing.discountAmount)} sobre{" "}
          {brl.format(pricing.idealPrice)} — piso protegido:{" "}
          {brl.format(pricing.floorPrice)}.
          {pricing.requiresApproval &&
            " O preço final fica abaixo do piso — exige aprovação."}
        </p>
      )}
      {belowFloor && !pricing?.discountAmount && (
        <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>
            O preço comercial ajustado está abaixo do piso protegido (
            {brl.format(pricing?.floorPrice ?? 0)}).
          </span>
        </div>
      )}

      {consolidatable.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <Layers className="h-3.5 w-3.5 shrink-0 translate-y-0.5" />
          <span>
            Componente(s) consolidável(is) repetidos entre os serviços
            selecionados —{" "}
            {consolidatable
              .map((g) => `"${g.name}" (${g.occurrences}×)`)
              .join(", ")}
            . Considere um desconto de consolidação para não cobrar em
            duplicidade.
          </span>
        </div>
      )}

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
          <>
            {/* Filtros da lista (busca / categoria / ordem) */}
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <div className="relative min-w-[160px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-navy-100/40" />
                <input
                  type="text"
                  value={svcSearch}
                  onChange={(e) => setSvcSearch(e.target.value)}
                  placeholder="Buscar serviço…"
                  className="w-full rounded-lg border border-white/10 bg-navy-950/60 py-1.5 pl-8 pr-2 text-xs text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none"
                />
              </div>
              {svcCategoryOptions.length > 0 && (
                <select
                  value={svcCategory}
                  onChange={(e) => setSvcCategory(e.target.value)}
                  className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
                >
                  <option value="">Todas as categorias</option>
                  {svcCategoryOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
              <select
                value={svcSort}
                onChange={(e) => setSvcSort(e.target.value)}
                className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
              >
                {COMBO_SVC_SORTS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-white/10 bg-navy-950/40 p-2">
              {visibleServices.length === 0 && (
                <p className="px-2 py-3 text-center text-xs text-navy-100/40">
                  Nenhum serviço encontrado com esses filtros.
                </p>
              )}
              {visibleServices.map((s) => {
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
          </>
        )}
      </div>

      <ExternalAddonLinksField
        value={externalAddons}
        onChange={setExternalAddons}
      />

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
