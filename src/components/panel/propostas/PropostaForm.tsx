"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { Check, Layers3, Package } from "lucide-react";
import {
  createProposalSchema,
  updateProposalSchema,
} from "@/lib/propostas/validation";
import type { ProposalDTO } from "@/lib/propostas/types";
import { TERMINAL_STAGES } from "@/lib/crm/types";
import type { DealDTO, DealBoard } from "@/lib/crm/types";
import { CurrencyField } from "@/components/panel/shared/CurrencyField";
import { formatCurrencyValue } from "@/lib/currency";
import {
  RECURRENCE_LABELS,
  type ServiceType,
  type Recurrence,
} from "@/lib/comercial/types";

const BILLING_CADENCES: Recurrence[] = [
  "MONTHLY",
  "QUARTERLY",
  "SEMIANNUAL",
  "YEARLY",
];

interface Pickable {
  id: string;
  name: string;
  price: number;
  description?: string | null;
  audience?: string | null;
  services?: { id: string; name: string }[];
  type?: ServiceType;
  recurrence?: Recurrence | null;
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
}

const EMPTY: FormValues = {
  title: "",
  dealId: "",
  clientId: "",
  discount: "",
  billingCadence: "",
  validUntil: "",
  notes: "",
};

function dtoToForm(p: ProposalDTO): FormValues {
  return {
    title: p.title,
    dealId: p.dealId ?? "",
    clientId: p.clientId ?? "",
    discount: p.discount != null ? formatCurrencyValue(p.discount) : "",
    billingCadence: p.billingCadence ?? "",
    validUntil: p.validUntil ? p.validUntil.slice(0, 10) : "",
    notes: p.notes ?? "",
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

export function PropostaForm({
  initial,
  onSuccess,
  onCancel,
}: {
  initial?: ProposalDTO;
  onSuccess: (p: ProposalDTO) => void;
  onCancel: () => void;
}) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [solutionError, setSolutionError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [deals, setDeals] = useState<DealDTO[]>([]);
  const [services, setServices] = useState<Pickable[]>([]);
  const [combos, setCombos] = useState<Pickable[]>([]);
  const [solution, setSolution] = useState<{
    kind: "service" | "combo";
    id: string;
  } | null>(() => {
    const item = initial?.items[0];
    return item ? { kind: item.kind, id: item.refId } : null;
  });
  const [linkMode, setLinkModeState] = useState<"deal" | "client">(() =>
    initial?.dealId ? "deal" : initial?.clientId ? "client" : "deal",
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
    defaultValues: initial ? dtoToForm(initial) : EMPTY,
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
    fetch("/api/painel/clientes?page=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j?.clients) return;
        setClients(j.clients);
        // O <select> só ganha as <option> depois deste fetch; sem isto, o
        // defaultValue do RHF (aplicado no mount, com a lista ainda vazia)
        // não encontra a opção e a proposta perde a exibição do cliente.
        if (initial?.clientId) setValue("clientId", initial.clientId);
      })
      .catch(() => {});
    fetch("/api/painel/crm")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { board?: DealBoard } | null) => {
        if (!j?.board) return;
        const flat = Object.values(j.board)
          .flat()
          .filter((d) => !TERMINAL_STAGES.includes(d.stage));
        setDeals(flat);
        if (initial?.dealId) setValue("dealId", initial.dealId);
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
    // Roda só uma vez, ao montar (dropdown de cliente/serviço/combo não
    // muda durante a sessão do modal); ignora exhaustive-deps de propósito.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = useMemo(() => {
    if (!solution) return null;
    return (solution.kind === "combo" ? combos : services).find(
      (item) => item.id === solution.id,
    );
  }, [combos, services, solution]);

  const discountStr = watch("discount");
  const previewTotal = useMemo(() => {
    const discount =
      Number(String(discountStr).replace(/\./g, "").replace(",", ".")) || 0;
    return Math.max(0, (selected?.price ?? 0) - discount);
  }, [discountStr, selected]);

  const choose = (kind: "service" | "combo", id: string) => {
    setSolution({ kind, id });
    setSolutionError(null);
  };

  const isRecurringSolution = selected?.type === "RECURRING";

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    setSolutionError(null);
    const payload = {
      ...values,
      billingCadence: isRecurringSolution ? values.billingCadence : "",
      serviceIds: solution?.kind === "service" ? [solution.id] : [],
      comboIds: solution?.kind === "combo" ? [solution.id] : [],
    };
    const schema = isEdit ? updateProposalSchema : createProposalSchema;
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "serviceIds") setSolutionError(issue.message);
        if (typeof key === "string" && key in EMPTY) {
          setError(key as keyof FormValues, { message: issue.message });
        }
      }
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

  const solutionCard = (item: Pickable, kind: "service" | "combo") => {
    const active = solution?.id === item.id && solution.kind === kind;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => choose(kind, item.id)}
        aria-pressed={active}
        className={`relative w-full rounded-xl border p-3 text-left transition ${
          active
            ? "border-blue-400 bg-blue-500/10 shadow-[0_0_0_1px_rgba(96,165,250,.25)]"
            : "border-white/10 bg-navy-950/35 hover:border-white/25 hover:bg-white/5"
        }`}
      >
        {active && (
          <span className="absolute right-3 top-3 grid h-5 w-5 place-items-center rounded-full bg-blue-500 text-white">
            <Check className="h-3.5 w-3.5" />
          </span>
        )}
        <span className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-blue-300">
          {kind === "combo" ? (
            <Layers3 className="h-4 w-4" />
          ) : (
            <Package className="h-4 w-4" />
          )}
          {kind === "combo" ? "Combo" : "Serviço"}
        </span>
        <span className="block pr-7 text-sm font-semibold text-white">
          {item.name}
        </span>
        {item.description && (
          <span className="mt-1 block line-clamp-2 text-xs leading-5 text-navy-100/50">
            {item.description}
          </span>
        )}
        {kind === "combo" && item.services?.length ? (
          <span className="mt-2 block text-xs text-navy-100/40">
            {item.services.length} serviços incluídos
          </span>
        ) : null}
        <span className="mt-3 block text-sm font-bold text-emerald-300">
          {item.price > 0 ? brl.format(item.price) : "Sob consulta"}
        </span>
      </button>
    );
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
            {/* Controlado (Controller) de propósito, mesmo fix do Responsável
                em TarefaForm.tsx: as <option> só existem depois do fetch de
                /api/painel/crm — num <select> não-controlado (register), o
                valor inicial (editar uma proposta já vinculada) não "cola" e
                volta pra "Selecione um negócio...", apagando o vínculo se a
                proposta for salva sem reselecionar. */}
            <Controller
              control={control}
              name="dealId"
              render={({ field }) => (
                <select id="dealId" className={inputCls} {...field}>
                  <option value="" className="bg-navy-950">
                    Selecione um negócio...
                  </option>
                  {/* Negócio já vinculado mas que saiu da lista (fechado/
                      perdido — TERMINAL_STAGES não entra no fetch acima):
                      mantém visível e selecionável pra não sumir do form. */}
                  {initial?.dealId &&
                    !deals.some((d) => d.id === initial.dealId) && (
                      <option value={initial.dealId} className="bg-navy-950">
                        {initial.dealTitle ?? "Negócio"}
                        {initial.clientName
                          ? ` — ${initial.clientName}`
                          : ""}{" "}
                        (encerrado)
                      </option>
                    )}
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
        <legend className={labelCls}>Solução recomendada *</legend>
        <p className="mb-3 text-xs leading-5 text-navy-100/45">
          Selecione apenas um serviço ou combo. A proposta será gerada como uma
          solução única e personalizada.
        </p>
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-navy-100/50">
              Combos
            </p>
            <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
              {combos.length ? (
                combos.map((item) => solutionCard(item, "combo"))
              ) : (
                <p className="rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/40">
                  Nenhum combo cadastrado.
                </p>
              )}
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-navy-100/50">
              Serviços
            </p>
            <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
              {services.length ? (
                services.map((item) => solutionCard(item, "service"))
              ) : (
                <p className="rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/40">
                  Nenhum serviço cadastrado.
                </p>
              )}
            </div>
          </div>
        </div>
        {solutionError && (
          <p className="mt-2 text-xs text-red-400">{solutionError}</p>
        )}
      </fieldset>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <CurrencyField
          control={control}
          name="discount"
          label="Desconto (R$)"
          error={errors.discount?.message}
        />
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

      {isRecurringSolution && (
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

      <div className="flex items-center justify-between rounded-xl border border-blue-400/20 bg-blue-500/10 px-4 py-3">
        <span className="text-sm text-navy-100/70">
          Investimento da solução
        </span>
        <span className="text-lg font-bold text-emerald-300">
          {brl.format(previewTotal)}
        </span>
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
