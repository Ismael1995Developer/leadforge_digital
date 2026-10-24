"use client";

import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import { formatCurrencyValue, currencyToNumber } from "@backend/lib/currency";
import {
  CurrencyField,
  CurrencyInput,
} from "@frontend/components/panel/shared/CurrencyField";
import { createServiceSchema } from "@backend/lib/comercial/validation";
import {
  RECURRENCES,
  RECURRENCE_LABELS,
  type Recurrence,
  type ServiceDTO,
} from "@backend/lib/comercial/types";
import {
  BILLING_TYPES,
  BILLING_TYPE_LABELS,
  COMPONENT_KINDS,
  COMPONENT_KIND_LABELS,
  SERVICE_NATURES,
  SERVICE_NATURE_LABELS,
  NATURE_RECURRENCE_MODE,
  NATURE_BILLING_TYPES,
  NATURE_DEFAULT_RECURRENCE,
  type BillingType,
  type ComponentKind,
  type ServiceNature,
} from "@backend/lib/precifica/catalogo-types";
import {
  SERVICE_CATEGORIES,
  getCategoryAreaLink,
} from "@backend/lib/precifica/categorias-servico";
import {
  TECHNICAL_AREAS,
  getTechnicalArea,
  type BillingAvailability,
  type AreaBillingProfile,
} from "@backend/lib/precifica/areas-tecnicas";
import { marketAlert, type MarketAlert } from "@backend/lib/precifica/motor";
import {
  ExternalAddonLinksField,
  fromExternalAddonLinkDTO,
  type ExternalAddonLinkValue,
} from "./ExternalAddonLinksField";

interface ComponentRow {
  name: string;
  kind: ComponentKind;
  hours: string;
  unitPrice: string;
  defaultQuantity: string;
  technicalAreaId: string;
  consolidatable: boolean;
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
  consolidatable: false,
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
interface SlaOptionRef extends OptionRef {
  additionalPct: number;
}
interface ComponentTemplateOptionRef {
  id: string;
  name: string;
  kind: ComponentKind;
  hours: number | null;
  unitPrice: number | null;
  defaultQuantity: number;
  technicalAreaId: string | null;
  consolidatable: boolean;
}
interface PrecificaOptions {
  complexityProfiles: OptionRef[];
  slaProfiles: SlaOptionRef[];
  componentTemplates: ComponentTemplateOptionRef[];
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

interface FormValues {
  name: string;
  nature: ServiceNature | "";
  recurrence: Recurrence | "";
  minPrice: string;
  idealPrice: string;
  premiumPrice: string;
  priceOverrideReason: string;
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
  // ---- Precifica Fase 4: faixa de mercado (opcional, só informativo) ----
  marketMinPrice: string;
  marketAvgPrice: string;
  marketMaxPrice: string;
}

const EMPTY: FormValues = {
  name: "",
  nature: "",
  recurrence: "",
  minPrice: "",
  idealPrice: "",
  premiumPrice: "",
  priceOverrideReason: "",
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
  marketMinPrice: "",
  marketAvgPrice: "",
  marketMaxPrice: "",
};

function dtoToForm(s: ServiceDTO): FormValues {
  const numStr = (n: number | null) => (n != null ? String(n) : "");
  return {
    name: s.name,
    nature: s.nature ?? "",
    recurrence: s.recurrence ?? "",
    minPrice: s.minPrice != null ? formatCurrencyValue(s.minPrice) : "",
    idealPrice: s.idealPrice != null ? formatCurrencyValue(s.idealPrice) : "",
    premiumPrice:
      s.premiumPrice != null ? formatCurrencyValue(s.premiumPrice) : "",
    priceOverrideReason: s.priceOverrideReason ?? "",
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
    marketMinPrice:
      s.marketMinPrice != null ? formatCurrencyValue(s.marketMinPrice) : "",
    marketAvgPrice:
      s.marketAvgPrice != null ? formatCurrencyValue(s.marketAvgPrice) : "",
    marketMaxPrice:
      s.marketMaxPrice != null ? formatCurrencyValue(s.marketMaxPrice) : "",
  };
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

interface QuoteState {
  prices: { minimo: number; recomendado: number; premium: number };
  totalCost: number;
  taxRate: number;
  commission: number;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const readOnlyCls =
  "flex h-[38px] w-full items-center rounded-lg border border-white/5 bg-navy-950/30 px-3 text-sm text-navy-100/70";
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
  const [externalAddons, setExternalAddons] = useState<
    ExternalAddonLinkValue[]
  >([]);
  const [showAdvanced, setShowAdvanced] = useState(isEdit);
  const [overridingPrice, setOverridingPrice] = useState(() =>
    Boolean(initial?.priceOverrideReason),
  );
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

  const watchedCategoryId = watch("categoryId");
  const selectedCategory = SERVICE_CATEGORIES.find(
    (c) => c.id === watchedCategoryId,
  );
  // Categoria filtra as áreas técnicas permitidas (§3/§5). Sem categoria
  // ainda escolhida, mostra todas — preserva o valor atual mesmo se ele
  // cair fora da lista permitida (dado legado, editando um serviço antigo).
  const categoryLink = watchedCategoryId
    ? getCategoryAreaLink(watchedCategoryId)
    : undefined;

  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quote, setQuote] = useState<QuoteState | null>(null);
  // Motivo da simulação não ter retornado preço (ex.: sem custo/hora no
  // espaço, erro do servidor) — mostrado abaixo dos campos em vez de deixar
  // os preços em "—" sem explicação.
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const watchedArea = watch("technicalAreaId");
  const watchedComplexity = watch("complexityId");
  const watchedSla = watch("slaId");
  const watchedHours = watch("defaultHours");
  const watchedDirectCosts = watch("directCosts");
  const watchedRecurrence = watch("recurrence");
  const watchedNature = watch("nature");
  const watchedBillingType = watch("billingType");
  const watchedIdealPrice = watch("idealPrice");

  // Perfil de cobrança recomendado para a área técnica selecionada.
  const areaProfile = watchedArea
    ? getTechnicalArea(watchedArea)?.billing
    : undefined;
  const areaOptions = categoryLink
    ? TECHNICAL_AREAS.filter(
        (a) =>
          categoryLink.allowedAreaIds.includes(a.id) || a.id === watchedArea,
      )
    : TECHNICAL_AREAS;
  const recurrenceWarn =
    areaProfile && watchedRecurrence
      ? recurrenceAvailability(areaProfile, watchedRecurrence)
      : undefined;

  // Natureza do serviço governa a Recorrência (§1): avulso trava "sem
  // recorrência"; recorrente/híbrido exigem periodicidade; personalizado é
  // livre. Governa também quais modelos de cobrança aparecem no select.
  const recurrenceMode = watchedNature
    ? NATURE_RECURRENCE_MODE[watchedNature]
    : "optional";
  const recurrenceRequired = recurrenceMode === "required";
  const natureAllowedBilling = watchedNature
    ? NATURE_BILLING_TYPES[watchedNature]
    : BILLING_TYPES;
  const billingTypeOptions: BillingType[] =
    watchedBillingType && !natureAllowedBilling.includes(watchedBillingType)
      ? [...natureAllowedBilling, watchedBillingType]
      : natureAllowedBilling;

  const typedIdealPrice = watchedIdealPrice
    ? currencyToNumber(watchedIdealPrice)
    : 0;
  const belowMinimum = Boolean(
    quote &&
      overridingPrice &&
      typedIdealPrice > 0 &&
      typedIdealPrice < quote.prices.minimo,
  );
  const marginPreview =
    quote && typedIdealPrice > 0
      ? 1 - quote.taxRate - quote.commission - quote.totalCost / typedIdealPrice
      : null;

  // Faixa de mercado (§10) — só informativo, nunca bloqueia o cálculo.
  const watchedMarketMin = watch("marketMinPrice");
  const watchedMarketMax = watch("marketMaxPrice");
  const marketPriceAlert: MarketAlert =
    typedIdealPrice > 0
      ? marketAlert(
          typedIdealPrice,
          watchedMarketMin ? currencyToNumber(watchedMarketMin) : null,
          watchedMarketMax ? currencyToNumber(watchedMarketMax) : null,
        )
      : null;

  const toggleOverride = () => {
    if (overridingPrice && quote) {
      // Voltando pro automático: restaura o valor calculado pelo motor.
      setValue("idealPrice", formatCurrencyValue(quote.prices.recomendado));
      setValue("priceOverrideReason", "");
    }
    setOverridingPrice((v) => !v);
  };

  /**
   * Ao trocar a área técnica, aplica o modelo recomendado (natureza + tipo de
   * cobrança + periodicidade). Roda só na interação do usuário — não no
   * carregamento de um serviço existente, que preserva o que foi salvo.
   */
  const areaReg = register("technicalAreaId");
  const applyAreaDefaults = (areaId: string) => {
    const billing = getTechnicalArea(areaId)?.billing;
    if (!billing) return;
    setValue("nature", billing.suggestedNature);
    setValue("recurrence", billing.suggestedRecurrence ?? "");
    setValue("billingType", billing.suggestedBillingType);
  };

  /**
   * Ao trocar a categoria, seleciona automaticamente a área técnica padrão
   * (§24.2) e cascateia o resto do modelo recomendado por essa área. Roda só
   * na interação do usuário.
   */
  const categoryReg = register("categoryId");
  const applyCategoryDefaults = (categoryId: string) => {
    const link = getCategoryAreaLink(categoryId);
    if (!link) return;
    // Adia pro próximo tick: `areaOptions` só é recalculada (e a <option>
    // do default só existe no DOM) depois que o React re-renderiza com a
    // nova categoria. Setar o valor antes disso é ignorado silenciosamente
    // pelo <select> nativo (nenhuma <option> correspondente ainda).
    setTimeout(() => {
      setValue("technicalAreaId", link.defaultAreaId);
      applyAreaDefaults(link.defaultAreaId);
    }, 0);
  };

  /**
   * Ao trocar a natureza manualmente: trava/exige a recorrência conforme o
   * modo, e descarta um tipo de cobrança que não seja mais compatível.
   */
  const natureReg = register("nature");
  const applyNatureDefaults = (nature: ServiceNature | "") => {
    if (!nature) return;
    const mode = NATURE_RECURRENCE_MODE[nature];
    if (mode === "locked-empty") {
      setValue("recurrence", "");
    } else if (mode === "required" && !watch("recurrence")) {
      setValue(
        "recurrence",
        areaProfile?.suggestedRecurrence ??
          NATURE_DEFAULT_RECURRENCE[nature] ??
          "MONTHLY",
      );
    }
    const currentBilling = watch("billingType");
    if (
      currentBilling &&
      !NATURE_BILLING_TYPES[nature].includes(currentBilling)
    ) {
      setValue("billingType", "");
    }
  };

  /** Insere um novo componente pré-preenchido a partir de um modelo (§6). */
  const applyTemplate = (templateId: string) => {
    const t = options?.componentTemplates.find((x) => x.id === templateId);
    if (!t) return;
    setComponents((rows) => [
      ...rows,
      {
        name: t.name,
        kind: t.kind,
        hours: t.hours != null ? String(t.hours) : "",
        unitPrice: t.unitPrice != null ? formatCurrencyValue(t.unitPrice) : "",
        defaultQuantity: String(t.defaultQuantity),
        technicalAreaId: t.technicalAreaId ?? "",
        consolidatable: t.consolidatable,
      },
    ]);
  };

  // Chave estável (não recriada a cada render) dos componentes válidos, para
  // disparar a simulação só quando o CONTEÚDO deles muda — evitar-la como
  // dependência direta do efeito faria a busca reexecutar a cada tecla
  // digitada em qualquer outro campo do formulário.
  const componentsKey = JSON.stringify(components.filter((c) => c.name.trim()));
  const externalAddonsKey = JSON.stringify(externalAddons);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    const validComponents = JSON.parse(componentsKey) as ComponentRow[];
    const validExternalAddons = JSON.parse(
      externalAddonsKey,
    ) as ExternalAddonLinkValue[];
    const hours = watchedHours
      ? Number(String(watchedHours).replace(",", "."))
      : 0;
    if (hours <= 0 && validComponents.length === 0) {
      setQuote(null);
      setQuoteError(null);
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
            components:
              validComponents.length > 0
                ? validComponents.map((c) => ({
                    kind: c.kind,
                    hours: c.hours
                      ? Number(c.hours.replace(",", "."))
                      : undefined,
                    unitPrice: c.unitPrice
                      ? currencyToNumber(c.unitPrice)
                      : undefined,
                    quantity: c.defaultQuantity
                      ? Number(c.defaultQuantity)
                      : undefined,
                    technicalAreaId: c.technicalAreaId || undefined,
                  }))
                : undefined,
            externalAddons: validExternalAddons,
          }),
        });
        if (!res.ok) {
          // Erros esperados vêm como { error } (ex.: "Sem custo por hora
          // calculado..."); sem corpo legível, cai na mensagem genérica.
          const j = await res.json().catch(() => null);
          throw new Error(
            j?.error ??
              `Erro ${res.status} ao simular o preço — tente novamente.`,
          );
        }
        const { result } = await res.json();
        setQuote({
          prices: result.prices,
          totalCost: result.totalCost,
          taxRate: result.taxRate,
          commission: result.commission,
        });
        setQuoteError(null);
        setValue("minPrice", formatCurrencyValue(result.prices.minimo));
        setValue("premiumPrice", formatCurrencyValue(result.prices.premium));
        if (!overridingPrice) {
          setValue(
            "idealPrice",
            formatCurrencyValue(result.prices.recomendado),
          );
        }
      } catch (e) {
        setQuote(null);
        setQuoteError(
          e instanceof Error && e.message
            ? e.message
            : "Não foi possível calcular o preço agora.",
        );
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
    componentsKey,
    externalAddonsKey,
    overridingPrice,
    setValue,
  ]);

  useEffect(() => {
    fetch("/api/painel/precifica/opcoes")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j) return;
        setOptions(j);
        // SLA padrão inicia "Normal" (§24.5) — só em criação, sem SLA ainda
        // escolhido. "Normal" é o perfil sem adicional (additionalPct 0).
        if (!isEdit && !watch("slaId")) {
          const normal = (j.slaProfiles as SlaOptionRef[]).find(
            (s) => s.additionalPct === 0,
          );
          if (normal) setValue("slaId", normal.id);
        }
      })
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
                consolidatable: c.consolidatable,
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
          if (s?.externalAddons) {
            setExternalAddons(s.externalAddons.map(fromExternalAddonLinkDTO));
          }
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    if (belowMinimum && !values.priceOverrideReason.trim()) {
      setError("priceOverrideReason", {
        message: "Justifique o preço abaixo do mínimo calculado.",
      });
      return;
    }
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
          consolidatable: c.consolidatable,
        })),
      addons: addons
        .filter((a) => a.name.trim())
        .map((a) => ({
          name: a.name,
          price: a.price ? currencyToNumber(a.price) : undefined,
          hours: a.hours ? Number(a.hours.replace(",", ".")) : undefined,
          recurring: a.recurring,
        })),
      externalAddons: externalAddons.map((link) => ({
        externalAddonId: link.externalAddonId,
        saleMode: link.saleMode,
        quantity: link.quantity,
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
            {...categoryReg}
            onChange={(e) => {
              categoryReg.onChange(e);
              applyCategoryDefaults(e.target.value);
            }}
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
          <label className={labelCls} htmlFor="nature">
            Natureza do serviço *
          </label>
          <select
            id="nature"
            className={inputCls}
            {...natureReg}
            onChange={(e) => {
              natureReg.onChange(e);
              applyNatureDefaults(e.target.value as ServiceNature | "");
            }}
          >
            <option value="" className="bg-navy-950">
              Selecione...
            </option>
            {SERVICE_NATURES.map((n) => (
              <option key={n} value={n} className="bg-navy-950">
                {SERVICE_NATURE_LABELS[n]}
              </option>
            ))}
          </select>
          {errors.nature && (
            <p className="mt-1 text-xs text-red-400">{errors.nature.message}</p>
          )}
        </div>
      </div>

      {recurrenceMode !== "locked-empty" && (
        <div>
          <label className={labelCls} htmlFor="recurrence">
            Recorrência{recurrenceRequired ? " *" : ""}
          </label>
          <select
            id="recurrence"
            className={inputCls}
            {...register("recurrence")}
          >
            {!recurrenceRequired && (
              <option value="" className="bg-navy-950">
                Sem recorrência
              </option>
            )}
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
          {errors.recurrence && (
            <p className="mt-1 text-xs text-red-400">
              {errors.recurrence.message}
            </p>
          )}
          {recurrenceWarn === "nao" && (
            <p className="mt-1 text-[11px] text-amber-400/80">
              Periodicidade não recomendada para esta área — o serviço costuma
              ser faturado mensalmente.
            </p>
          )}
        </div>
      )}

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
            {areaOptions.map((a) => (
              <option key={a.id} value={a.id} className="bg-navy-950">
                {a.name}
              </option>
            ))}
          </select>
          {categoryLink && (
            <p className="mt-1 text-[11px] text-navy-100/40">
              Lista filtrada pelas áreas permitidas nesta categoria.
            </p>
          )}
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
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className={labelCls}>Preço mín. (R$)</label>
          <div className={readOnlyCls}>
            {quote
              ? brl.format(quote.prices.minimo)
              : quoteLoading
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
            <>
              <CurrencyField
                control={control}
                name="idealPrice"
                error={errors.idealPrice?.message}
              />
              {marginPreview != null && (
                <p
                  className={`mt-1 text-[11px] ${
                    belowMinimum ? "text-red-400" : "text-navy-100/40"
                  }`}
                >
                  Margem: {(marginPreview * 100).toFixed(1)}%
                  {belowMinimum ? " — abaixo do mínimo calculado" : ""}
                </p>
              )}
              {belowMinimum && (
                <div className="mt-2">
                  <label className={labelCls} htmlFor="priceOverrideReason">
                    Justificativa (obrigatória abaixo do mínimo) *
                  </label>
                  <textarea
                    id="priceOverrideReason"
                    rows={2}
                    className={`${inputCls} resize-none`}
                    placeholder="Por que este preço fica abaixo do mínimo calculado..."
                    {...register("priceOverrideReason")}
                  />
                  {errors.priceOverrideReason && (
                    <p className="mt-1 text-xs text-red-400">
                      {errors.priceOverrideReason.message}
                    </p>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className={readOnlyCls}>
              {quote
                ? brl.format(quote.prices.recomendado)
                : quoteLoading
                  ? "Calculando..."
                  : "—"}
            </div>
          )}
        </div>
        <div>
          <label className={labelCls}>Preço premium (R$)</label>
          <div className={readOnlyCls}>
            {quote
              ? brl.format(quote.prices.premium)
              : quoteLoading
                ? "Calculando..."
                : "—"}
          </div>
        </div>
      </div>

      {!quote && !quoteLoading && quoteError && (
        <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {quoteError}
        </p>
      )}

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

      {/* ---- Configuração avançada (recolhida por padrão na criação) ---- */}
      <div className="rounded-xl border border-white/10 bg-white/5">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-white"
        >
          <span>
            Personalizar cálculo{" "}
            <span className="text-[11px] font-normal text-navy-100/40">
              (complexidade, SLA, prazos, custos, componentes...)
            </span>
          </span>
          <span className="text-navy-100/50">{showAdvanced ? "−" : "+"}</span>
        </button>
        {showAdvanced && (
          <div className="space-y-4 border-t border-white/10 p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                  {billingTypeOptions.map((b) => (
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
                <Controller
                  control={control}
                  name="complexityId"
                  render={({ field }) => (
                    <select id="complexityId" className={inputCls} {...field}>
                      <option value="" className="bg-navy-950">
                        —
                      </option>
                      {options?.complexityProfiles.map((o) => (
                        <option key={o.id} value={o.id} className="bg-navy-950">
                          {o.name}
                        </option>
                      ))}
                    </select>
                  )}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="slaId">
                  SLA padrão
                </label>
                <Controller
                  control={control}
                  name="slaId"
                  render={({ field }) => (
                    <select id="slaId" className={inputCls} {...field}>
                      <option value="" className="bg-navy-950">
                        —
                      </option>
                      {options?.slaProfiles.map((o) => (
                        <option key={o.id} value={o.id} className="bg-navy-950">
                          {o.name}
                        </option>
                      ))}
                    </select>
                  )}
                />
              </div>
              <CurrencyField
                control={control}
                name="directCosts"
                label="Custos diretos padrão (R$)"
                error={errors.directCosts?.message}
              />
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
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

            <div>
              <p className={labelCls}>
                Faixa de mercado (R$){" "}
                <span className="font-normal text-navy-100/40">
                  — opcional, só para comparar; nunca altera o cálculo
                </span>
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <CurrencyField
                  control={control}
                  name="marketMinPrice"
                  label="Mínimo observado"
                  error={errors.marketMinPrice?.message}
                />
                <CurrencyField
                  control={control}
                  name="marketAvgPrice"
                  label="Médio observado"
                  error={errors.marketAvgPrice?.message}
                />
                <CurrencyField
                  control={control}
                  name="marketMaxPrice"
                  label="Máximo observado"
                  error={errors.marketMaxPrice?.message}
                />
              </div>
              {marketPriceAlert === "below" && (
                <p className="mt-1 text-[11px] text-amber-400/80">
                  O preço comercial está abaixo do mínimo observado no mercado.
                </p>
              )}
              {marketPriceAlert === "above" && (
                <p className="mt-1 text-[11px] text-amber-400/80">
                  O preço comercial está acima do máximo observado no mercado.
                </p>
              )}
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

            {/* ---- Componentes (§4/§6/§9) ---- */}
            <div className="border-t border-white/10 pt-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-white">
                  Componentes{" "}
                  <span className="font-normal text-navy-100/40">
                    (o serviço é a soma dos componentes)
                  </span>
                </p>
                <div className="flex items-center gap-2">
                  {Boolean(options?.componentTemplates.length) && (
                    <select
                      className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-[11px] text-navy-100/70 focus:border-orange-400/60 focus:outline-none"
                      value=""
                      onChange={(e) => {
                        if (e.target.value) applyTemplate(e.target.value);
                      }}
                    >
                      <option value="" className="bg-navy-950">
                        Usar modelo...
                      </option>
                      {options?.componentTemplates.map((t) => (
                        <option key={t.id} value={t.id} className="bg-navy-950">
                          {t.name}
                        </option>
                      ))}
                    </select>
                  )}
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
                      className="space-y-2 rounded-lg border border-white/10 bg-navy-950/40 p-2"
                    >
                      <div className="grid grid-cols-12 gap-2">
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
                            setComponents((rows) =>
                              rows.filter((_, j) => j !== i),
                            )
                          }
                          className="col-span-1 flex items-center justify-center rounded-lg text-red-300/70 hover:bg-white/5 hover:text-red-300"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="grid grid-cols-12 items-center gap-2">
                        <select
                          className={`${inputCls} col-span-7`}
                          value={c.technicalAreaId}
                          onChange={(e) =>
                            setComponents((rows) =>
                              rows.map((r, j) =>
                                j === i
                                  ? { ...r, technicalAreaId: e.target.value }
                                  : r,
                              ),
                            )
                          }
                        >
                          <option value="" className="bg-navy-950">
                            Área do serviço (padrão)
                          </option>
                          {TECHNICAL_AREAS.map((a) => (
                            <option
                              key={a.id}
                              value={a.id}
                              className="bg-navy-950"
                            >
                              {a.name}
                            </option>
                          ))}
                        </select>
                        <label className="col-span-5 inline-flex items-center gap-1.5 text-[11px] text-navy-100/60">
                          <input
                            type="checkbox"
                            checked={c.consolidatable}
                            onChange={(e) =>
                              setComponents((rows) =>
                                rows.map((r, j) =>
                                  j === i
                                    ? {
                                        ...r,
                                        consolidatable: e.target.checked,
                                      }
                                    : r,
                                ),
                              )
                            }
                            className="h-3.5 w-3.5 rounded border-white/20 bg-navy-950"
                          />
                          Consolidável no combo
                        </label>
                      </div>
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
                <p className="text-[11px] text-navy-100/30">
                  Nenhum adicional.
                </p>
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

            <div className="border-t border-white/10 pt-3">
              <ExternalAddonLinksField
                value={externalAddons}
                onChange={setExternalAddons}
                serviceCategoryId={watchedCategoryId}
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
