"use client";

import { useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import {
  createProposalSchema,
  updateProposalSchema,
} from "@backend/lib/propostas/validation";
import type { ProposalDTO, ProposalItem } from "@backend/lib/propostas/types";
import { splitProposalAmounts } from "@backend/lib/propostas/status";
import { planProposalBilling } from "@backend/lib/propostas/billing-plan";
import {
  activePixDiscountBps,
  isPixDiscountActive,
} from "@backend/lib/propostas/commercial-terms";
import {
  buildDownPaymentFromForm,
  downPaymentToForm,
} from "@backend/lib/propostas/down-payment-input";
import {
  RECURRING_CADENCE_LABELS,
  RECURRING_CADENCE_MONTHS,
} from "@backend/lib/propostas/commercial-display";
import { CommercialPlan } from "@frontend/components/propostas/CommercialPlan";
import { TERMINAL_STAGES } from "@backend/lib/crm/types";
import type { DealDTO, DealBoard } from "@backend/lib/crm/types";
import {
  RECURRENCE_LABELS,
  type Recurrence,
} from "@backend/lib/comercial/types";

const BILLING_CADENCES: Recurrence[] = [
  "MONTHLY",
  "QUARTERLY",
  "SEMIANNUAL",
  "YEARLY",
];

/** Serviço/combo do catálogo, como listado pra escolha em cada linha. */
interface Pickable {
  id: string;
  name: string;
  price: number;
  description?: string | null;
  type?: string;
}
interface ClientOption {
  id: string;
  companyName: string;
}
interface FormValues {
  title: string;
  dealId: string;
  clientId: string;
  discount: string;
  billingCadence: string;
  validUntil: string;
  notes: string;
  billingPlanVersion: boolean;
  contractTermMonths: string;
  recurringCadenceMonths: string;
  setupMode: "UPFRONT" | "DISTRIBUTED";
  setupInstallmentCount: string;
  setupInstallmentCadenceMonths: string;
  pixEnabled: boolean;
  pixDiscountEnabled: boolean;
  pixDiscountPercent: string;
  creditCardEnabled: boolean;
  creditCardMaxInstallments: string;
  boletoEnabled: boolean;
  /** Entrada sobre o setup/avulso (FIX.12): valor em reais ou percentual. */
  downPaymentMode: "NONE" | "FIXED" | "PERCENTAGE";
  downPaymentValue: string;
  downPaymentBalanceDueDays: string;
}

const EMPTY: FormValues = {
  title: "",
  dealId: "",
  clientId: "",
  discount: "",
  billingCadence: "",
  validUntil: "",
  notes: "",
  billingPlanVersion: false,
  contractTermMonths: "3",
  recurringCadenceMonths: "1",
  setupMode: "UPFRONT",
  setupInstallmentCount: "3",
  setupInstallmentCadenceMonths: "1",
  pixEnabled: true,
  pixDiscountEnabled: false,
  pixDiscountPercent: "5",
  creditCardEnabled: true,
  creditCardMaxInstallments: "12",
  boletoEnabled: true,
  downPaymentMode: "NONE",
  downPaymentValue: "",
  downPaymentBalanceDueDays: "",
};

function dtoToForm(p: ProposalDTO): FormValues {
  return {
    title: p.title,
    dealId: p.dealId ?? "",
    clientId: p.clientId ?? "",
    discount: p.discount != null ? String(p.discount) : "",
    billingCadence: p.billingCadence ?? "",
    validUntil: p.validUntil ? p.validUntil.slice(0, 10) : "",
    notes: p.notes ?? "",
    billingPlanVersion: p.billingPlanVersion === 2,
    contractTermMonths: String(p.contractTermMonths ?? 3),
    recurringCadenceMonths: String(p.recurringCadenceMonths ?? 1),
    setupMode: (p.setupInstallmentCount ?? 1) > 1 ? "DISTRIBUTED" : "UPFRONT",
    setupInstallmentCount: String(p.setupInstallmentCount ?? 3),
    setupInstallmentCadenceMonths: String(p.setupInstallmentCadenceMonths ?? 1),
    pixEnabled: p.commercialTermsSnapshot?.paymentMethods.pix.enabled ?? true,
    // Reabrir a edição respeita a configuração salva: caixa desligada continua
    // desligada (a regra é `isPixDiscountActive`, não um bps residual).
    pixDiscountEnabled: isPixDiscountActive(p.commercialTermsSnapshot),
    pixDiscountPercent: String(
      (activePixDiscountBps(p.commercialTermsSnapshot) || 500) / 100,
    ),
    creditCardEnabled:
      p.commercialTermsSnapshot?.paymentMethods.creditCard.enabled ?? true,
    creditCardMaxInstallments: String(
      p.commercialTermsSnapshot?.paymentMethods.creditCard.maxInstallments ??
        12,
    ),
    boletoEnabled:
      p.commercialTermsSnapshot?.paymentMethods.boleto.enabled ?? true,
    downPaymentMode: downPaymentToForm(p.commercialTermsSnapshot?.downPayment)
      .mode,
    downPaymentValue: downPaymentToForm(p.commercialTermsSnapshot?.downPayment)
      .value,
    downPaymentBalanceDueDays: downPaymentToForm(
      p.commercialTermsSnapshot?.downPayment,
    ).balanceDueDays,
  };
}

/**
 * Pix do snapshot: desconto ligado só com a caixa marcada e percentual válido
 * (> 0); desligado grava `discountEnabled: false` e `discountBps: 0`.
 */
function pixTerms(enabled: boolean, discountOn: boolean, percent: number) {
  const bps = Math.round(percent * 100);
  const active = enabled && discountOn && Number.isFinite(bps) && bps > 0;
  return {
    enabled,
    discountEnabled: active,
    discountBps: active ? bps : 0,
  };
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const priceOf = (x: { idealPrice: number | null; minPrice: number | null }) =>
  x.idealPrice ?? x.minPrice ?? 0;

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

/** Uma linha do construtor de serviços — "+ Adicionar serviço" empilha N
 *  destas. `key` é só identidade de UI (o mesmo refId pode aparecer em 2
 *  linhas diferentes — cada uma vira um item independente da proposta). */
interface ItemLine {
  key: string;
  kind: "service" | "combo" | "addon";
  refId: string;
  description: string;
  quantity: number;
  price: number;
  billingType: "RECURRING" | "ONE_TIME";
}

let lineSeq = 0;
function newLineKey(): string {
  lineSeq += 1;
  return `line-${lineSeq}`;
}

function emptyLine(): ItemLine {
  return {
    key: newLineKey(),
    kind: "service",
    refId: "",
    description: "",
    quantity: 1,
    price: 0,
    billingType: "ONE_TIME",
  };
}

function itemToLine(item: ProposalItem): ItemLine {
  return {
    key: newLineKey(),
    kind: item.kind,
    refId: item.refId,
    description: item.description ?? "",
    quantity: item.quantity && item.quantity > 0 ? item.quantity : 1,
    price: item.price,
    billingType:
      item.billingType ?? (item.recurrence ? "RECURRING" : "ONE_TIME"),
  };
}

export function PropostaForm({
  initial,
  prefillDealId,
  prefillClientId,
  prefillTitle,
  onSuccess,
  onCancel,
}: {
  initial?: ProposalDTO;
  /** Pré-preenchimento pra criação a partir de um negócio (CRM Fase 3, §6) — ignorado em edição. */
  prefillDealId?: string;
  prefillClientId?: string;
  prefillTitle?: string;
  onSuccess: (p: ProposalDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [deals, setDeals] = useState<DealDTO[]>([]);
  const [services, setServices] = useState<Pickable[]>([]);
  const [combos, setCombos] = useState<Pickable[]>([]);
  const [addons, setAddons] = useState<Pickable[]>([]);
  // Serviços da proposta (Fase 9: repetível — antes só 1 serviço OU 1 combo
  // no total). Todos os itens existentes entram aqui na edição (antes só o
  // primeiro item populava o form; os demais eram descartados ao salvar).
  const [lines, setLines] = useState<ItemLine[]>(() =>
    initial?.items.length ? initial.items.map(itemToLine) : [emptyLine()],
  );
  const [linkMode, setLinkModeState] = useState<"deal" | "client">(() =>
    initial?.dealId || prefillDealId
      ? "deal"
      : initial?.clientId || prefillClientId
        ? "client"
        : "deal",
  );

  const {
    register,
    handleSubmit,
    watch,
    setError,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial
      ? dtoToForm(initial)
      : {
          ...EMPTY,
          dealId: prefillDealId ?? "",
          clientId: prefillClientId ?? "",
          title: prefillTitle ?? "",
        },
  });

  // Negócio e Cliente direto são mutuamente exclusivos — trocar de modo
  // limpa o outro campo (o backend deriva o cliente a partir do negócio
  // quando dealId está preenchido, então isto é só higiene).
  const setLinkMode = (mode: "deal" | "client") => {
    setLinkModeState(mode);
    if (mode === "deal") setValue("clientId", "");
    else setValue("dealId", "");
  };

  useEffect(() => {
    fetch("/api/painel/clientes?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        // As <option> só existem depois deste fetch. Os selects de Cliente e
        // de Negócio são controlados (Controller): o valor do formulário é
        // reaplicado a cada render e aparece assim que a lista chega. Num
        // <select> não-controlado ele era aplicado antes de a opção existir e
        // a proposta reabria sem cliente.
        if (j?.clients) setClients(j.clients);
      })
      .catch(() => {});
    fetch("/api/painel/crm")
      .then((r) => (r.ok ? r.json() : null))
      .then(async (j: { board?: DealBoard } | null) => {
        if (!j?.board) return;
        const flat = Object.values(j.board.columns)
          .flat()
          .filter((d) => !TERMINAL_STAGES.includes(d.stage));
        // O negócio pré-preenchido pode estar num pipeline diferente do
        // padrão (o board acima só traz o ativo) — busca à parte se faltar.
        const dealId = initial?.dealId ?? prefillDealId;
        if (dealId && !flat.some((d) => d.id === dealId)) {
          const dealRes = await fetch(`/api/painel/crm/${dealId}`).then((r) =>
            r.ok ? r.json() : null,
          );
          if (dealRes?.deal) flat.push(dealRes.deal);
        }
        setDeals(flat);
      })
      .catch(() => {});
    fetch("/api/painel/servicos")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (j) =>
          j?.services &&
          setServices(
            j.services.map(
              (
                s: Pickable & {
                  idealPrice: number | null;
                  minPrice: number | null;
                },
              ) => ({ ...s, price: priceOf(s) }),
            ),
          ),
      )
      .catch(() => {});
    fetch("/api/painel/combos")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (j) =>
          j?.combos &&
          setCombos(
            j.combos.map(
              (
                c: Pickable & {
                  idealPrice: number | null;
                  minPrice: number | null;
                },
              ) => ({ ...c, price: priceOf(c) }),
            ),
          ),
      )
      .catch(() => {});
    fetch("/api/painel/external-addons/options")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) =>
        setAddons(
          (j?.addons ?? []).map(
            (addon: {
              id: string;
              commercialName: string;
              salePrice: number;
              saleBillingPeriod: string;
            }) => ({
              id: addon.id,
              name: addon.commercialName,
              price: addon.salePrice,
              type:
                addon.saleBillingPeriod === "ONE_TIME"
                  ? "ONE_TIME"
                  : "RECURRING",
            }),
          ),
        ),
      )
      .catch(() => {});
    // Roda só uma vez, ao montar (dropdown de cliente/serviço/combo não
    // muda durante a sessão do modal); ignora exhaustive-deps de propósito.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const findCatalogItem = (
    kind: "service" | "combo" | "addon",
    refId: string,
  ): Pickable | undefined =>
    (kind === "combo" ? combos : kind === "addon" ? addons : services).find(
      (x) => x.id === refId,
    );

  const updateLine = (key: string, patch: Partial<ItemLine>) => {
    setLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    );
  };

  const pickCatalogItem = (key: string, value: string) => {
    if (!value) {
      updateLine(key, { kind: "service", refId: "" });
      return;
    }
    const [kind, refId] = value.split(":") as [
      "service" | "combo" | "addon",
      string,
    ];
    const found = findCatalogItem(kind, refId);
    updateLine(key, {
      kind,
      refId,
      price: found?.price ?? 0,
      description: found?.description ?? "",
      billingType: found?.type === "RECURRING" ? "RECURRING" : "ONE_TIME",
    });
    setItemsError(null);
  };

  const addLine = () => setLines((prev) => [...prev, emptyLine()]);
  const removeLine = (key: string) =>
    setLines((prev) => prev.filter((l) => l.key !== key));

  // Linhas sem serviço/combo escolhido ainda não valem como item — só
  // entram no cálculo/payload quando têm um refId de verdade.
  const validLines = useMemo(() => lines.filter((l) => l.refId), [lines]);

  const previewItems: ProposalItem[] = useMemo(
    () =>
      validLines.map((l) => ({
        kind: l.kind,
        refId: l.refId,
        name: findCatalogItem(l.kind, l.refId)?.name ?? "",
        price: l.price,
        quantity: l.quantity,
        billingType: l.billingType,
        description: l.description,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [validLines, services, combos],
  );

  const discountStr = watch("discount");
  const discountPct = useMemo(
    () => Math.min(100, Math.max(0, Number(discountStr) || 0)),
    [discountStr],
  );
  // Mesmo cálculo usado no backend (splitProposalAmounts) — o servidor
  // recalcula tudo de novo ao salvar; isto é só a prévia antes do round-trip.
  const amounts = useMemo(
    () => splitProposalAmounts(previewItems, discountPct),
    [previewItems, discountPct],
  );

  const isV2 = watch("billingPlanVersion");
  const contractTermMonths = Number(watch("contractTermMonths"));
  const recurringCadenceMonths = Number(watch("recurringCadenceMonths"));
  const setupMode = watch("setupMode");
  const setupInstallmentCount = Number(watch("setupInstallmentCount"));
  const setupInstallmentCadenceMonths = Number(
    watch("setupInstallmentCadenceMonths"),
  );
  const pixEnabled = watch("pixEnabled");
  const pixDiscountEnabled = watch("pixDiscountEnabled");
  const pixDiscountPercent = Number(watch("pixDiscountPercent"));
  const creditCardEnabled = watch("creditCardEnabled");
  const creditCardMaxInstallments = Number(watch("creditCardMaxInstallments"));
  const boletoEnabled = watch("boletoEnabled");
  const downPaymentMode = watch("downPaymentMode");
  const downPaymentValue = watch("downPaymentValue");
  const downPaymentBalanceDueDays = watch("downPaymentBalanceDueDays");

  const commercialTerms = useMemo(
    () => ({
      version: 2 as const,
      paymentMethods: {
        pix: pixTerms(pixEnabled, pixDiscountEnabled, pixDiscountPercent),
        creditCard: {
          enabled: creditCardEnabled,
          maxInstallments: creditCardMaxInstallments,
        },
        boleto: { enabled: boletoEnabled },
      },
      downPayment: buildDownPaymentFromForm(
        downPaymentMode,
        downPaymentValue,
        downPaymentBalanceDueDays,
      ),
    }),
    [
      downPaymentBalanceDueDays,
      downPaymentMode,
      downPaymentValue,
      boletoEnabled,
      creditCardEnabled,
      creditCardMaxInstallments,
      pixDiscountEnabled,
      pixDiscountPercent,
      pixEnabled,
    ],
  );

  const planPreview = useMemo(() => {
    if (!isV2) return { plan: null, error: null };
    try {
      return {
        plan: planProposalBilling({
          items: previewItems,
          discountPercent: discountPct,
          contractTermMonths,
          recurringCadenceMonths,
          setupInstallmentCount:
            setupMode === "UPFRONT" || amounts.setupNet === 0
              ? 1
              : setupInstallmentCount,
          setupInstallmentCadenceMonths:
            setupMode === "UPFRONT" || amounts.setupNet === 0
              ? 1
              : setupInstallmentCadenceMonths,
        }),
        error: null,
      };
    } catch (error) {
      return {
        plan: null,
        error:
          error instanceof Error
            ? error.message
            : "Condições comerciais inválidas",
      };
    }
  }, [
    amounts.setupNet,
    contractTermMonths,
    discountPct,
    isV2,
    previewItems,
    recurringCadenceMonths,
    setupInstallmentCadenceMonths,
    setupInstallmentCount,
    setupMode,
  ]);

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    setItemsError(null);
    if (values.billingPlanVersion && planPreview.error) {
      setServerError(planPreview.error);
      return;
    }
    const {
      billingPlanVersion: useV2,
      contractTermMonths: contractTerm,
      recurringCadenceMonths: recurringCadence,
      setupMode: selectedSetupMode,
      setupInstallmentCount: setupCount,
      setupInstallmentCadenceMonths: setupCadence,
      pixEnabled: allowPix,
      pixDiscountEnabled: allowPixDiscount,
      pixDiscountPercent: pixDiscount,
      creditCardEnabled: allowCreditCard,
      creditCardMaxInstallments: cardInstallments,
      boletoEnabled: allowBoleto,
      downPaymentMode: dpMode,
      downPaymentValue: dpValue,
      downPaymentBalanceDueDays: dpDays,
      ...baseValues
    } = values;
    const setupUpfront =
      selectedSetupMode === "UPFRONT" || amounts.setupNet === 0;
    const payload = {
      ...baseValues,
      billingCadence:
        !useV2 && amounts.hasRecurring ? values.billingCadence : "",
      items: validLines.map((l) => ({
        kind: l.kind,
        refId: l.refId,
        quantity: l.quantity,
        price: l.price,
        description: l.description,
        billingType: l.billingType,
      })),
      ...(useV2
        ? {
            billingPlanVersion: 2 as const,
            contractTermMonths: Number(contractTerm),
            recurringCadenceMonths: Number(recurringCadence),
            setupInstallmentCount: setupUpfront ? 1 : Number(setupCount),
            setupInstallmentCadenceMonths: setupUpfront
              ? 1
              : Number(setupCadence),
            commercialTermsSnapshot: {
              version: 2 as const,
              paymentMethods: {
                pix: pixTerms(allowPix, allowPixDiscount, Number(pixDiscount)),
                creditCard: {
                  enabled: allowCreditCard,
                  maxInstallments: Number(cardInstallments),
                },
                boleto: { enabled: allowBoleto },
              },
              downPayment: buildDownPaymentFromForm(dpMode, dpValue, dpDays),
            },
          }
        : {}),
    };
    const schema = isEdit ? updateProposalSchema : createProposalSchema;
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "items") setItemsError(issue.message);
        if (typeof key === "string" && key in EMPTY) {
          setError(key as keyof FormValues, { message: issue.message });
        }
      }
      const commercialIssue = parsed.error.issues.find((issue) =>
        [
          "billingPlanVersion",
          "contractTermMonths",
          "recurringCadenceMonths",
          "setupInstallmentCount",
          "setupInstallmentCadenceMonths",
          "commercialTermsSnapshot",
        ].includes(String(issue.path[0])),
      );
      if (commercialIssue) setServerError(commercialIssue.message);
      return;
    }
    try {
      const res = await fetch(
        isEdit
          ? `/api/painel/propostas/${initial!.id}`
          : "/api/painel/propostas",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok)
        throw new Error(
          json.error ||
            (isEdit ? "Erro ao salvar proposta" : "Erro ao criar proposta"),
        );
      onSuccess(json.proposal);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="title">
          Título da proposta *
        </label>
        <input
          id="title"
          className={inputCls}
          placeholder="Ex.: Presença Digital — Empresa X"
          {...register("title")}
        />
        {errors.title && (
          <p className="mt-1 text-xs text-red-400">{errors.title.message}</p>
        )}
      </div>

      <div>
        <label className={labelCls}>Vincular a</label>
        <div className="mb-2 inline-flex rounded-lg border border-white/10 bg-navy-950/40 p-1">
          <button
            type="button"
            onClick={() => setLinkMode("deal")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              linkMode === "deal"
                ? "bg-blue-500 text-white"
                : "text-navy-100/60 hover:text-white"
            }`}
          >
            Negócio (CRM)
          </button>
          <button
            type="button"
            onClick={() => setLinkMode("client")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              linkMode === "client"
                ? "bg-blue-500 text-white"
                : "text-navy-100/60 hover:text-white"
            }`}
          >
            Cliente direto
          </button>
        </div>
        {linkMode === "deal" ? (
          <>
            <Controller
              control={control}
              name="dealId"
              render={({ field }) => (
                <select id="dealId" className={inputCls} {...field}>
                  <option value="" className="bg-navy-950">
                    Selecione um negócio...
                  </option>
                  {deals.map((deal) => (
                    <option
                      key={deal.id}
                      value={deal.id}
                      className="bg-navy-950"
                    >
                      {deal.title}
                      {deal.clientName ? ` — ${deal.clientName}` : ""}
                    </option>
                  ))}
                </select>
              )}
            />
            {deals.length === 0 && (
              <p className="mt-1 text-xs text-navy-100/40">
                Nenhum negócio em aberto no CRM.
              </p>
            )}
          </>
        ) : (
          <Controller
            control={control}
            name="clientId"
            render={({ field }) => (
              <select id="clientId" className={inputCls} {...field}>
                <option value="" className="bg-navy-950">
                  Sem cliente vinculado
                </option>
                {clients.map((client) => (
                  <option
                    key={client.id}
                    value={client.id}
                    className="bg-navy-950"
                  >
                    {client.companyName}
                  </option>
                ))}
              </select>
            )}
          />
        )}
      </div>

      <fieldset>
        <legend className={labelCls}>Serviços da proposta *</legend>
        <p className="mb-3 text-xs leading-5 text-navy-100/45">
          Adicione um ou mais serviços. Cada linha é cobrada separadamente —
          recorrente (mensal etc.) ou avulsa (cobrança única).
        </p>

        <div className="space-y-3">
          {lines.map((line, idx) => (
            <div
              key={line.key}
              className="space-y-2.5 rounded-xl border border-white/10 bg-navy-950/35 p-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-navy-100/50">
                  Serviço {idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => removeLine(line.key)}
                  aria-label={`Remover serviço ${idx + 1}`}
                  className="rounded-lg p-1 text-navy-100/40 transition-colors hover:bg-red-500/10 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <div>
                <label
                  className={labelCls}
                  htmlFor={`line-service-${line.key}`}
                >
                  Serviço
                </label>
                <select
                  id={`line-service-${line.key}`}
                  className={inputCls}
                  value={line.refId ? `${line.kind}:${line.refId}` : ""}
                  onChange={(e) => pickCatalogItem(line.key, e.target.value)}
                >
                  <option value="" className="bg-navy-950">
                    Selecione um serviço ou combo...
                  </option>
                  {combos.length > 0 && (
                    <optgroup label="Combos">
                      {combos.map((c) => (
                        <option
                          key={c.id}
                          value={`combo:${c.id}`}
                          className="bg-navy-950"
                        >
                          {c.name}
                          {c.price > 0 ? ` — ${brl.format(c.price)}` : ""}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {services.length > 0 && (
                    <optgroup label="Serviços">
                      {services.map((s) => (
                        <option
                          key={s.id}
                          value={`service:${s.id}`}
                          className="bg-navy-950"
                        >
                          {s.name}
                          {s.price > 0 ? ` — ${brl.format(s.price)}` : ""}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {addons.length > 0 && (
                    <optgroup label="Add-ons opcionais">
                      {addons.map((addon) => (
                        <option
                          key={addon.id}
                          value={`addon:${addon.id}`}
                          className="bg-navy-950"
                        >
                          {addon.name}
                          {addon.price > 0
                            ? ` — ${brl.format(addon.price)}`
                            : ""}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div>
                <label className={labelCls} htmlFor={`line-desc-${line.key}`}>
                  Descrição
                </label>
                <input
                  id={`line-desc-${line.key}`}
                  className={inputCls}
                  value={line.description}
                  onChange={(e) =>
                    updateLine(line.key, { description: e.target.value })
                  }
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className={labelCls} htmlFor={`line-qty-${line.key}`}>
                    Quantidade
                  </label>
                  <input
                    id={`line-qty-${line.key}`}
                    type="number"
                    min={1}
                    step={1}
                    className={inputCls}
                    value={line.quantity}
                    onChange={(e) =>
                      updateLine(line.key, {
                        quantity: Math.max(
                          1,
                          Math.round(Number(e.target.value)) || 1,
                        ),
                      })
                    }
                  />
                </div>
                <div>
                  <label
                    className={labelCls}
                    htmlFor={`line-price-${line.key}`}
                  >
                    Valor (R$)
                  </label>
                  <input
                    id={`line-price-${line.key}`}
                    type="number"
                    min={0}
                    step="0.01"
                    className={inputCls}
                    value={line.price}
                    onChange={(e) =>
                      updateLine(line.key, {
                        price: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                  />
                </div>
                <div>
                  <label
                    className={labelCls}
                    htmlFor={`line-billing-${line.key}`}
                  >
                    Cobrança
                  </label>
                  <select
                    id={`line-billing-${line.key}`}
                    className={inputCls}
                    value={line.billingType}
                    onChange={(e) =>
                      updateLine(line.key, {
                        billingType: e.target.value as "RECURRING" | "ONE_TIME",
                      })
                    }
                  >
                    <option value="RECURRING" className="bg-navy-950">
                      Recorrente
                    </option>
                    <option value="ONE_TIME" className="bg-navy-950">
                      Avulso
                    </option>
                  </select>
                </div>
              </div>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={addLine}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-white/15 px-3 py-2 text-xs font-medium text-navy-100/60 transition-colors hover:border-blue-400/50 hover:text-white"
        >
          <Plus className="h-3.5 w-3.5" /> Adicionar serviço
        </button>

        {itemsError && (
          <p className="mt-2 text-xs text-red-400">{itemsError}</p>
        )}
      </fieldset>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="discount">
            Desconto (%)
          </label>
          <select id="discount" className={inputCls} {...register("discount")}>
            <option value="" className="bg-navy-950">
              Sem desconto
            </option>
            <option value="10" className="bg-navy-950">
              10%
            </option>
            <option value="20" className="bg-navy-950">
              20%
            </option>
            <option value="30" className="bg-navy-950">
              30%
            </option>
            <option value="40" className="bg-navy-950">
              40%
            </option>
            <option value="50" className="bg-navy-950">
              50%
            </option>
          </select>
          {errors.discount?.message && (
            <p className="mt-1 text-xs text-red-400">
              {errors.discount.message}
            </p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="validUntil">
            Válida até
          </label>
          <input
            id="validUntil"
            type="date"
            className={inputCls}
            {...register("validUntil")}
          />
        </div>
      </div>

      <label className="flex items-start gap-3 rounded-xl border border-white/10 bg-navy-950/35 p-3">
        <input
          type="checkbox"
          aria-label="Usar condições comerciais v2"
          checked={isV2}
          disabled={initial?.billingPlanVersion === 2}
          onChange={(event) =>
            setValue("billingPlanVersion", event.target.checked, {
              shouldDirty: true,
            })
          }
          className="mt-0.5 h-4 w-4 rounded border-white/20 bg-navy-950"
        />
        <span>
          <span className="block text-sm font-semibold text-white">
            Usar condições comerciais v2
          </span>
          <span className="mt-0.5 block text-xs leading-5 text-navy-100/50">
            Separa a vigência do contrato da cadência de cobrança e permite
            distribuir os serviços avulsos.
          </span>
        </span>
      </label>

      {isV2 ? (
        <fieldset className="space-y-5 rounded-2xl border border-orange-400/20 bg-orange-500/5 p-4">
          <legend className="px-2 text-sm font-bold text-orange-300">
            Condições comerciais
          </legend>

          <div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-navy-100/50">
              Vigência
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="contractTermMonths">
                  Prazo do contrato
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="contractTermMonths"
                    type="number"
                    min={1}
                    max={60}
                    step={1}
                    className={inputCls}
                    {...register("contractTermMonths")}
                  />
                  <span className="text-xs text-navy-100/50">meses</span>
                </div>
              </div>
              <div>
                <label className={labelCls} htmlFor="recurringCadenceMonths">
                  Cadência recorrente
                </label>
                <select
                  id="recurringCadenceMonths"
                  className={inputCls}
                  {...register("recurringCadenceMonths")}
                >
                  {RECURRING_CADENCE_MONTHS.map((months) => (
                    <option key={months} value={months} className="bg-navy-950">
                      {RECURRING_CADENCE_LABELS[months]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-navy-100/45">
              O prazo define a duração do contrato; a cadência define quando o
              valor recorrente é cobrado.
            </p>
          </div>

          <div className="border-t border-white/10 pt-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-navy-100/50">
              Serviços avulsos / setup
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-2 rounded-lg border border-white/10 p-3 text-sm text-white">
                <input
                  type="radio"
                  value="UPFRONT"
                  {...register("setupMode")}
                />
                À vista
              </label>
              <label className="flex items-center gap-2 rounded-lg border border-white/10 p-3 text-sm text-white">
                <input
                  type="radio"
                  value="DISTRIBUTED"
                  disabled={amounts.setupNet === 0}
                  {...register("setupMode")}
                />
                Distribuir durante o contrato
              </label>
            </div>
            {setupMode === "DISTRIBUTED" && amounts.setupNet > 0 ? (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls} htmlFor="setupInstallmentCount">
                    Quantidade de cobranças
                  </label>
                  <input
                    id="setupInstallmentCount"
                    type="number"
                    min={1}
                    max={60}
                    step={1}
                    className={inputCls}
                    {...register("setupInstallmentCount")}
                  />
                </div>
                <div>
                  <label
                    className={labelCls}
                    htmlFor="setupInstallmentCadenceMonths"
                  >
                    Intervalo entre cobranças
                  </label>
                  <select
                    id="setupInstallmentCadenceMonths"
                    className={inputCls}
                    {...register("setupInstallmentCadenceMonths")}
                  >
                    {Array.from(
                      {
                        length: Math.max(
                          1,
                          Math.min(60, contractTermMonths || 1),
                        ),
                      },
                      (_, index) => index + 1,
                    ).map((months) => (
                      <option
                        key={months}
                        value={months}
                        className="bg-navy-950"
                      >
                        {months} {months === 1 ? "mês" : "meses"}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}
          </div>

          <div className="border-t border-white/10 pt-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-navy-100/50">
              Formas de pagamento
            </p>
            <div className="space-y-3">
              <div className="rounded-xl border border-white/10 p-3">
                <label className="flex items-center gap-2 text-sm font-semibold text-white">
                  <input type="checkbox" {...register("pixEnabled")} /> Pix
                </label>
                {pixEnabled ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="flex items-center gap-2 text-xs text-navy-100/70">
                      <input
                        type="checkbox"
                        {...register("pixDiscountEnabled")}
                      />
                      Conceder desconto no Pix
                    </label>
                    {pixDiscountEnabled ? (
                      <div>
                        <label
                          className={labelCls}
                          htmlFor="pixDiscountPercent"
                        >
                          Desconto Pix (%)
                        </label>
                        <input
                          id="pixDiscountPercent"
                          type="number"
                          min={0}
                          max={100}
                          step="0.01"
                          className={inputCls}
                          {...register("pixDiscountPercent")}
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="rounded-xl border border-white/10 p-3">
                <label className="flex items-center gap-2 text-sm font-semibold text-white">
                  <input type="checkbox" {...register("creditCardEnabled")} />
                  Cartão
                </label>
                {creditCardEnabled ? (
                  <div className="mt-3 max-w-xs">
                    <label
                      className={labelCls}
                      htmlFor="creditCardMaxInstallments"
                    >
                      Máximo de parcelas do cartão
                    </label>
                    <select
                      id="creditCardMaxInstallments"
                      className={inputCls}
                      {...register("creditCardMaxInstallments")}
                    >
                      {Array.from({ length: 12 }, (_, index) => index + 1).map(
                        (count) => (
                          <option
                            key={count}
                            value={count}
                            className="bg-navy-950"
                          >
                            {count}x
                          </option>
                        ),
                      )}
                    </select>
                    <p className="mt-1 text-[11px] text-navy-100/40">
                      Parcelamento do cartão; não altera as cobranças do setup.
                    </p>
                  </div>
                ) : null}
              </div>

              <label className="flex items-center gap-2 rounded-xl border border-white/10 p-3 text-sm font-semibold text-white">
                <input type="checkbox" {...register("boletoEnabled")} /> Boleto
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 p-3">
            <p className="text-sm font-semibold text-white">Entrada</p>
            <p className="mt-1 text-[11px] text-navy-100/40">
              Cobrada primeiro sobre o setup/avulso; o saldo vira uma segunda
              cobrança. O valor final é calculado no servidor.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div>
                <label className={labelCls} htmlFor="downPaymentMode">
                  Tipo de entrada
                </label>
                <select
                  id="downPaymentMode"
                  className={inputCls}
                  {...register("downPaymentMode")}
                >
                  <option value="NONE" className="bg-navy-950">
                    Sem entrada
                  </option>
                  <option value="FIXED" className="bg-navy-950">
                    Valor fixo (R$)
                  </option>
                  <option value="PERCENTAGE" className="bg-navy-950">
                    Percentual (%)
                  </option>
                </select>
              </div>
              {downPaymentMode !== "NONE" ? (
                <>
                  <div>
                    <label className={labelCls} htmlFor="downPaymentValue">
                      {downPaymentMode === "FIXED"
                        ? "Valor da entrada (R$)"
                        : "Percentual da entrada (%)"}
                    </label>
                    <input
                      id="downPaymentValue"
                      inputMode="decimal"
                      className={inputCls}
                      {...register("downPaymentValue")}
                    />
                  </div>
                  <div>
                    <label
                      className={labelCls}
                      htmlFor="downPaymentBalanceDueDays"
                    >
                      Saldo vence em (dias)
                    </label>
                    <input
                      id="downPaymentBalanceDueDays"
                      inputMode="numeric"
                      className={inputCls}
                      {...register("downPaymentBalanceDueDays")}
                    />
                  </div>
                </>
              ) : null}
            </div>
          </div>

          {planPreview.plan ? (
            <CommercialPlan
              plan={planPreview.plan}
              recurringCadenceMonths={recurringCadenceMonths}
              terms={commercialTerms}
              tone="dark"
            />
          ) : (
            <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {planPreview.error}
            </p>
          )}
        </fieldset>
      ) : null}

      {amounts.hasRecurring && !isV2 && (
        <div>
          <label className={labelCls} htmlFor="billingCadence">
            Cadência de cobrança
          </label>
          <select
            id="billingCadence"
            className={inputCls}
            {...register("billingCadence")}
          >
            {BILLING_CADENCES.map((c) => (
              <option
                key={c}
                value={c === "MONTHLY" ? "" : c}
                className="bg-navy-950"
              >
                {RECURRENCE_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label className={labelCls} htmlFor="notes">
          Observações comerciais
        </label>
        <textarea
          id="notes"
          rows={2}
          className={`${inputCls} resize-none`}
          placeholder="Condições, prazo de início ou informações importantes..."
          {...register("notes")}
        />
      </div>

      {!isV2 ? (
        <div className="space-y-1.5 rounded-xl border border-blue-400/20 bg-blue-500/10 px-4 py-3">
          <div className="flex items-center justify-between text-sm">
            <span className="text-navy-100/70">Recorrente</span>
            <span className="font-semibold text-white">
              {brl.format(amounts.recurringNet)}/mês
            </span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-navy-100/70">Avulso/Setup</span>
            <span className="font-semibold text-white">
              {brl.format(amounts.setupNet)}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-white/10 pt-1.5">
            <span className="text-sm text-navy-100/70">Total inicial</span>
            <span className="text-lg font-bold text-emerald-300">
              {brl.format(amounts.recurringNet + amounts.setupNet)}
            </span>
          </div>
        </div>
      ) : null}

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
          {isSubmitting
            ? isEdit
              ? "Salvando..."
              : "Gerando..."
            : isEdit
              ? "Salvar alterações"
              : "Gerar proposta"}
        </button>
      </div>
    </form>
  );
}
