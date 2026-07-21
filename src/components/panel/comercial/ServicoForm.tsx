"use client";

import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import { formatCurrencyValue, currencyToNumber } from "@/lib/currency";
import {
  CurrencyField,
  CurrencyInput,
} from "@/components/panel/shared/CurrencyField";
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
  COMPONENT_KINDS,
  COMPONENT_KIND_LABELS,
  type BillingType,
  type ComponentKind,
} from "@/lib/precifica/catalogo-types";
import { SERVICE_CATEGORIES } from "@/lib/precifica/categorias-servico";
import {
  TECHNICAL_AREAS,
  getTechnicalArea,
  type BillingAvailability,
  type AreaBillingProfile,
} from "@/lib/precifica/areas-tecnicas";

interface ComponentRow {
  name: string;
  kind: ComponentKind;
  hours: string;
  unitPrice: string;
  defaultQuantity: string;
  technicalAreaId: string;
}
interface AddonRow {
  name: string;
  price: string;
  hours: string;
  recurring: boolean;
}
const EMPTY_COMPONENT: ComponentRow = {
  name: "",
  kind: "UNIT",
  hours: "",
  unitPrice: "",
  defaultQuantity: "1",
  technicalAreaId: "",
};
const EMPTY_ADDON: AddonRow = {
  name: "",
  price: "",
  hours: "",
  recurring: false,
};

interface OptionRef {
  id: string;
  name: string;
}
interface PrecificaOptions {
  complexityProfiles: OptionRef[];
  slaProfiles: OptionRef[];
}

/** Sufixo exibido na opção de periodicidade conforme a matriz da área. */
const AVAILABILITY_SUFFIX: Record<BillingAvailability, string> = {
  sim: "",
  opcional: " · opcional",
  raro: " · raro",
  nao: " · não recomendado",
};

/** Disponibilidade de uma periodicidade (Recurrence) na matriz da área. */
function recurrenceAvailability(
  profile: AreaBillingProfile,
  rec: Recurrence,
): BillingAvailability | undefined {
  return profile.periodicity[rec as keyof AreaBillingProfile["periodicity"]];
}

/** Tipo (ServiceType) sugerido a partir do tipo de cobrança da área. */
function serviceTypeFor(
  billingType: BillingType,
  hasRecurrence: boolean,
): ServiceType {
  if (hasRecurrence) return "RECURRING";
  if (billingType === "SETUP") return "SETUP";
  return "ONE_OFF";
}

interface FormValues {
  name: string;
  type: ServiceType;
  recurrence: Recurrence | "";
  minPrice: string;
  idealPrice: string;
  premiumPrice: string;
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
  type: "RECURRING",
  recurrence: "",
  minPrice: "",
  idealPrice: "",
  premiumPrice: "",
  description: "",
  active: true,
  categoryId: "",
  technicalAreaId: "",
  complexityId: "",
  slaId: "",
  billingType: "",
  defaultHours: "10",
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
    type: s.type,
    recurrence: s.recurrence ?? "",
    minPrice: s.minPrice != null ? formatCurrencyValue(s.minPrice) : "",
    idealPrice: s.idealPrice != null ? formatCurrencyValue(s.idealPrice) : "",
    premiumPrice:
      s.premiumPrice != null ? formatCurrencyValue(s.premiumPrice) : "",
    description: s.description ?? "",
    active: s.active,
    categoryId: s.categoryId ?? "",
    technicalAreaId: s.technicalAreaId ?? "",
    complexityId: s.complexityId ?? "",
    slaId: s.slaId ?? "",
    billingType: s.billingType ?? "",
    defaultHours: s.defaultHours != null ? numStr(s.defaultHours) : "10",
    standardDeliveryDays: numStr(s.standardDeliveryDays),
    minimumDeliveryDays: numStr(s.minimumDeliveryDays),
    includedRevisions: numStr(s.includedRevisions),
    directCosts:
      s.directCosts != null ? formatCurrencyValue(s.directCosts) : "",
    internalDescription: s.internalDescription ?? "",
    commercialDescription: s.commercialDescription ?? "",
  };
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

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
  const [components, setComponents] = useState<ComponentRow[]>([]);
  const [addons, setAddons] = useState<AddonRow[]>([]);
  const {
    register,
    handleSubmit,
    setError,
    control,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial ? dtoToForm(initial) : EMPTY,
  });
  const isRecurring = watch("type") === "RECURRING";
  const watchedCategoryId = watch("categoryId");
  const selectedCategory = SERVICE_CATEGORIES.find(
    (c) => c.id === watchedCategoryId,
  );

  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quotePrices, setQuotePrices] = useState<{
    minimo: number;
    recomendado: number;
    premium: number;
  } | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const watchedArea = watch("technicalAreaId");
  const watchedComplexity = watch("complexityId");
  const watchedSla = watch("slaId");
  const watchedHours = watch("defaultHours");
  const watchedDirectCosts = watch("directCosts");
  const watchedRecurrence = watch("recurrence");

  // Perfil de cobrança recomendado para a área técnica selecionada.
  const areaProfile = watchedArea
    ? getTechnicalArea(watchedArea)?.billing
    : undefined;
  const recurrenceWarn =
    areaProfile && watchedRecurrence
      ? recurrenceAvailability(areaProfile, watchedRecurrence)
      : undefined;

  /**
   * Ao trocar a área técnica, aplica o modelo recomendado (tipo de cobrança +
   * periodicidade + tipo do serviço). Roda só na interação do usuário — não no
   * carregamento de um serviço existente, que preserva o que foi salvo.
   */
  const areaReg = register("technicalAreaId");
  const applyAreaDefaults = (areaId: string) => {
    const billing = getTechnicalArea(areaId)?.billing;
    if (!billing) return;
    const rec = billing.suggestedRecurrence ?? "";
    setValue("billingType", billing.suggestedBillingType);
    setValue("recurrence", rec);
    setValue(
      "type",
      serviceTypeFor(billing.suggestedBillingType, Boolean(rec)),
    );
  };

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    const hours = watchedHours
      ? Number(String(watchedHours).replace(",", "."))
      : 0;
    if (hours <= 0) {
      setQuotePrices(null);
      return;
    }

    setQuoteLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch("/api/painel/precifica/simular", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            hours,
            technicalAreaId: watchedArea || undefined,
            complexityId: watchedComplexity || undefined,
            slaId: watchedSla || undefined,
            directCosts: watchedDirectCosts
              ? currencyToNumber(watchedDirectCosts)
              : undefined,
          }),
        });
        if (!res.ok) throw new Error();
        const { result } = await res.json();
        const p = result.prices as {
          minimo: number;
          recomendado: number;
          premium: number;
        };
        setQuotePrices(p);
        setValue("minPrice", formatCurrencyValue(p.minimo));
        setValue("idealPrice", formatCurrencyValue(p.recomendado));
        setValue("premiumPrice", formatCurrencyValue(p.premium));
      } catch {
        setQuotePrices(null);
      } finally {
        setQuoteLoading(false);
      }
    }, 600);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [
    watchedArea,
    watchedComplexity,
    watchedSla,
    watchedHours,
    watchedDirectCosts,
    setValue,
  ]);

  useEffect(() => {
    fetch("/api/painel/precifica/opcoes")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setOptions(j))
      .catch(() => {});
    // Ao editar, busca o detalhe completo (componentes/adicionais).
    if (initial) {
      fetch(`/api/painel/servicos/${initial.id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          const s = j?.service as ServiceDTO | undefined;
          if (s?.components?.length) {
            setComponents(
              s.components.map((c) => ({
                name: c.name,
                kind: c.kind,
                hours: c.hours != null ? String(c.hours) : "",
                unitPrice:
                  c.unitPrice != null ? formatCurrencyValue(c.unitPrice) : "",
                defaultQuantity: String(c.defaultQuantity),
                technicalAreaId: c.technicalAreaId ?? "",
              })),
            );
          }
          if (s?.addons?.length) {
            setAddons(
              s.addons.map((a) => ({
                name: a.name,
                price: a.price != null ? formatCurrencyValue(a.price) : "",
                hours: a.hours != null ? String(a.hours) : "",
                recurring: a.recurring,
              })),
            );
          }
        })
        .catch(() => {});
    }
  }, [initial]);

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const payload = {
      ...values,
      components: components
        .filter((c) => c.name.trim())
        .map((c) => ({
          name: c.name,
          kind: c.kind,
          hours: c.hours ? Number(c.hours.replace(",", ".")) : undefined,
          unitPrice: c.unitPrice ? currencyToNumber(c.unitPrice) : undefined,
          defaultQuantity: c.defaultQuantity
            ? Number(c.defaultQuantity)
            : undefined,
          technicalAreaId: c.technicalAreaId || undefined,
        })),
      addons: addons
        .filter((a) => a.name.trim())
        .map((a) => ({
          name: a.name,
          price: a.price ? currencyToNumber(a.price) : undefined,
          hours: a.hours ? Number(a.hours.replace(",", ".")) : undefined,
          recurring: a.recurring,
        })),
    };
    const parsed = createServiceSchema.safeParse(payload);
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
          <label className={labelCls} htmlFor="categoryId">
            Categoria *
          </label>
          <select
            id="categoryId"
            className={inputCls}
            {...register("categoryId")}
          >
            <option value="" className="bg-navy-950">
              Selecione...
            </option>
            {SERVICE_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id} className="bg-navy-950">
                {c.name}
              </option>
            ))}
          </select>
          {selectedCategory && (
            <p className="mt-1 text-[11px] text-navy-100/40">
              Ex.: {selectedCategory.example}
            </p>
          )}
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
          {RECURRENCES.map((r) => {
            const avail = areaProfile
              ? recurrenceAvailability(areaProfile, r)
              : undefined;
            return (
              <option key={r} value={r} className="bg-navy-950">
                {RECURRENCE_LABELS[r]}
                {avail ? AVAILABILITY_SUFFIX[avail] : ""}
              </option>
            );
          })}
        </select>
        {recurrenceWarn === "nao" && (
          <p className="mt-1 text-[11px] text-amber-400/80">
            Periodicidade não recomendada para esta área — o serviço costuma ser
            faturado mensalmente.
          </p>
        )}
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
        <div className="px-4 py-3 text-sm font-medium text-white">
          Calculadora de preços{" "}
          <span className="text-[11px] font-normal text-navy-100/40">
            (preencha horas para calcular automaticamente)
          </span>
        </div>
        <div className="space-y-4 border-t border-white/10 p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="technicalAreaId">
                Área técnica principal
              </label>
              <select
                id="technicalAreaId"
                className={inputCls}
                {...areaReg}
                onChange={(e) => {
                  areaReg.onChange(e);
                  applyAreaDefaults(e.target.value);
                }}
              >
                <option value="" className="bg-navy-950">
                  —
                </option>
                {TECHNICAL_AREAS.map((a) => (
                  <option key={a.id} value={a.id} className="bg-navy-950">
                    {a.name}
                  </option>
                ))}
              </select>
              {areaProfile && (
                <p className="mt-1 text-[11px] text-navy-100/40">
                  Modelo recomendado: {areaProfile.modelLabel}
                  {areaProfile.hasSetup === "sim"
                    ? " · com setup"
                    : areaProfile.hasSetup === "opcional"
                      ? " · setup opcional"
                      : ""}
                </p>
              )}
            </div>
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
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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

          {(quoteLoading || quotePrices) && (
            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-4 py-3">
              {quoteLoading ? (
                <p className="text-xs text-navy-100/50">Calculando preços...</p>
              ) : quotePrices ? (
                <div className="space-y-1">
                  <p className="text-[11px] font-medium text-emerald-400">
                    Preços calculados pelo motor
                  </p>
                  <div className="flex flex-wrap gap-4 text-xs">
                    <span className="text-navy-100/60">
                      Mínimo:{" "}
                      <span className="font-semibold text-white">
                        {brl.format(quotePrices.minimo)}
                      </span>
                    </span>
                    <span className="text-navy-100/60">
                      Ideal:{" "}
                      <span className="font-semibold text-emerald-400">
                        {brl.format(quotePrices.recomendado)}
                      </span>
                    </span>
                    <span className="text-navy-100/60">
                      Premium:{" "}
                      <span className="font-semibold text-white">
                        {brl.format(quotePrices.premium)}
                      </span>
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
          )}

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

          {/* ---- Componentes (§9) ---- */}
          <div className="border-t border-white/10 pt-3">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold text-white">
                Componentes{" "}
                <span className="font-normal text-navy-100/40">
                  (o serviço é a soma dos componentes)
                </span>
              </p>
              <button
                type="button"
                onClick={() =>
                  setComponents((c) => [...c, { ...EMPTY_COMPONENT }])
                }
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] font-medium text-navy-100/70 hover:bg-white/5 hover:text-white"
              >
                <Plus className="h-3 w-3" /> Componente
              </button>
            </div>
            {components.length === 0 ? (
              <p className="text-[11px] text-navy-100/30">
                Nenhum componente. Opcional — use para compor o preço por
                partes.
              </p>
            ) : (
              <div className="space-y-2">
                {components.map((c, i) => (
                  <div
                    key={i}
                    className="grid grid-cols-12 gap-2 rounded-lg border border-white/10 bg-navy-950/40 p-2"
                  >
                    <input
                      className={`${inputCls} col-span-4`}
                      placeholder="Nome do componente"
                      value={c.name}
                      onChange={(e) =>
                        setComponents((rows) =>
                          rows.map((r, j) =>
                            j === i ? { ...r, name: e.target.value } : r,
                          ),
                        )
                      }
                    />
                    <select
                      className={`${inputCls} col-span-3`}
                      value={c.kind}
                      onChange={(e) =>
                        setComponents((rows) =>
                          rows.map((r, j) =>
                            j === i
                              ? {
                                  ...r,
                                  kind: e.target.value as ComponentKind,
                                }
                              : r,
                          ),
                        )
                      }
                    >
                      {COMPONENT_KINDS.map((k) => (
                        <option key={k} value={k} className="bg-navy-950">
                          {COMPONENT_KIND_LABELS[k]}
                        </option>
                      ))}
                    </select>
                    {c.kind === "HOURS" ? (
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        className={`${inputCls} col-span-2`}
                        placeholder="horas"
                        value={c.hours}
                        onChange={(e) =>
                          setComponents((rows) =>
                            rows.map((r, j) =>
                              j === i ? { ...r, hours: e.target.value } : r,
                            ),
                          )
                        }
                      />
                    ) : (
                      <div className="col-span-2">
                        <CurrencyInput
                          value={c.unitPrice}
                          onChange={(v) =>
                            setComponents((rows) =>
                              rows.map((r, j) =>
                                j === i ? { ...r, unitPrice: v } : r,
                              ),
                            )
                          }
                        />
                      </div>
                    )}
                    <input
                      type="number"
                      min="1"
                      className={`${inputCls} col-span-2`}
                      placeholder="qtd"
                      value={c.defaultQuantity}
                      onChange={(e) =>
                        setComponents((rows) =>
                          rows.map((r, j) =>
                            j === i
                              ? { ...r, defaultQuantity: e.target.value }
                              : r,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setComponents((rows) => rows.filter((_, j) => j !== i))
                      }
                      className="col-span-1 flex items-center justify-center rounded-lg text-red-300/70 hover:bg-white/5 hover:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ---- Adicionais opcionais ---- */}
          <div className="border-t border-white/10 pt-3">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold text-white">
                Adicionais{" "}
                <span className="font-normal text-navy-100/40">
                  (itens opcionais que o cliente pode contratar)
                </span>
              </p>
              <button
                type="button"
                onClick={() => setAddons((a) => [...a, { ...EMPTY_ADDON }])}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] font-medium text-navy-100/70 hover:bg-white/5 hover:text-white"
              >
                <Plus className="h-3 w-3" /> Adicional
              </button>
            </div>
            {addons.length === 0 ? (
              <p className="text-[11px] text-navy-100/30">Nenhum adicional.</p>
            ) : (
              <div className="space-y-2">
                {addons.map((a, i) => (
                  <div
                    key={i}
                    className="grid grid-cols-12 items-center gap-2 rounded-lg border border-white/10 bg-navy-950/40 p-2"
                  >
                    <input
                      className={`${inputCls} col-span-5`}
                      placeholder="Nome do adicional"
                      value={a.name}
                      onChange={(e) =>
                        setAddons((rows) =>
                          rows.map((r, j) =>
                            j === i ? { ...r, name: e.target.value } : r,
                          ),
                        )
                      }
                    />
                    <div className="col-span-4">
                      <CurrencyInput
                        value={a.price}
                        onChange={(v) =>
                          setAddons((rows) =>
                            rows.map((r, j) =>
                              j === i ? { ...r, price: v } : r,
                            ),
                          )
                        }
                      />
                    </div>
                    <label className="col-span-2 inline-flex items-center gap-1 text-[11px] text-navy-100/60">
                      <input
                        type="checkbox"
                        checked={a.recurring}
                        onChange={(e) =>
                          setAddons((rows) =>
                            rows.map((r, j) =>
                              j === i
                                ? { ...r, recurring: e.target.checked }
                                : r,
                            ),
                          )
                        }
                        className="h-3.5 w-3.5 rounded border-white/20 bg-navy-950"
                      />
                      mensal
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setAddons((rows) => rows.filter((_, j) => j !== i))
                      }
                      className="col-span-1 flex items-center justify-center rounded-lg text-red-300/70 hover:bg-white/5 hover:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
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
