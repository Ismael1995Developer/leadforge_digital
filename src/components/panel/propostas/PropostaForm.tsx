"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { Check, Layers3, Package, Search } from "lucide-react";
import {
  createProposalSchema,
  updateProposalSchema,
} from "@/lib/propostas/validation";
import type { ProposalDTO } from "@/lib/propostas/types";
import { TERMINAL_STAGES } from "@/lib/crm/types";
import type { DealDTO, DealBoard } from "@/lib/crm/types";
import {
  RECURRENCE_LABELS,
  SERVICE_TYPE_LABELS,
  type ServiceType,
  type Recurrence,
} from "@/lib/comercial/types";
import { getServiceCategory } from "@/lib/precifica/categorias-servico";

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
  category?: string;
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
    discount: p.discount != null ? String(p.discount) : "",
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
        if (!j?.clients) return;
        setClients(j.clients);
        // O <select> só ganha as <option> depois deste fetch; sem isto, o
        // defaultValue do RHF (aplicado no mount, com a lista ainda vazia)
        // não encontra a opção e a proposta perde a exibição do cliente.
        const clientId = initial?.clientId ?? prefillClientId;
        if (clientId) setValue("clientId", clientId);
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
        if (dealId) setValue("dealId", dealId);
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
                  categoryId?: string | null;
                  category?: string | null;
                },
              ) => ({
                ...s,
                price: priceOf(s),
                category:
                  (s.categoryId && getServiceCategory(s.categoryId)?.name) ||
                  s.category ||
                  undefined,
              }),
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

  // Busca (filtra combos E serviços), + categoria/tipo e ordem só p/ serviços.
  const [pickSearch, setPickSearch] = useState("");
  const [pickCategory, setPickCategory] = useState("");
  const [pickType, setPickType] = useState("");
  const [pickSort, setPickSort] = useState("name-asc");

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of services) if (s.category) set.add(s.category);
    return [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [services]);

  const sortPickables = (list: Pickable[]) => {
    const [key, dir] = pickSort.split("-");
    const mult = dir === "desc" ? -1 : 1;
    return [...list].sort((a, b) =>
      key === "price"
        ? (a.price - b.price) * mult
        : a.name.localeCompare(b.name, "pt-BR") * mult,
    );
  };

  const visibleCombos = useMemo(() => {
    const q = pickSearch.trim().toLowerCase();
    return sortPickables(
      combos.filter((c) => !q || c.name.toLowerCase().includes(q)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [combos, pickSearch, pickSort]);

  const visibleServices = useMemo(() => {
    const q = pickSearch.trim().toLowerCase();
    return sortPickables(
      services.filter((s) => {
        if (q && !s.name.toLowerCase().includes(q)) return false;
        if (pickCategory && s.category !== pickCategory) return false;
        if (pickType && s.type !== pickType) return false;
        return true;
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, pickSearch, pickCategory, pickType, pickSort]);

  const discountStr = watch("discount");
  const discountPct = useMemo(
    () => Math.min(100, Math.max(0, Number(discountStr) || 0)),
    [discountStr],
  );
  const previewTotal = useMemo(() => {
    const gross = selected?.price ?? 0;
    return Math.max(0, gross * (1 - discountPct / 100));
  }, [discountPct, selected]);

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
            <select id="dealId" className={inputCls} {...register("dealId")}>
              <option value="" className="bg-navy-950">
                Selecione um negócio...
              </option>
              {deals.map((deal) => (
                <option key={deal.id} value={deal.id} className="bg-navy-950">
                  {deal.title}
                  {deal.clientName ? ` — ${deal.clientName}` : ""}
                </option>
              ))}
            </select>
            {deals.length === 0 && (
              <p className="mt-1 text-xs text-navy-100/40">
                Nenhum negócio em aberto no CRM.
              </p>
            )}
          </>
        ) : (
          <select id="clientId" className={inputCls} {...register("clientId")}>
            <option value="" className="bg-navy-950">
              Sem cliente vinculado
            </option>
            {clients.map((client) => (
              <option key={client.id} value={client.id} className="bg-navy-950">
                {client.companyName}
              </option>
            ))}
          </select>
        )}
      </div>

      <fieldset>
        <legend className={labelCls}>Solução recomendada *</legend>
        <p className="mb-3 text-xs leading-5 text-navy-100/45">
          Selecione apenas um serviço ou combo. A proposta será gerada como uma
          solução única e personalizada.
        </p>

        {/* Filtros: busca (combos+serviços) + ordem; categoria/tipo p/ serviços */}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-navy-100/40" />
            <input
              type="text"
              value={pickSearch}
              onChange={(e) => setPickSearch(e.target.value)}
              placeholder="Buscar combo ou serviço…"
              className={`${inputCls} py-1.5 pl-8 text-xs`}
            />
          </div>
          {categoryOptions.length > 0 && (
            <select
              value={pickCategory}
              onChange={(e) => setPickCategory(e.target.value)}
              className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-xs text-white focus:border-blue-400/60 focus:outline-none"
              title="Categoria (serviços)"
            >
              <option value="">Todas as categorias</option>
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
          <select
            value={pickType}
            onChange={(e) => setPickType(e.target.value)}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-xs text-white focus:border-blue-400/60 focus:outline-none"
            title="Tipo (serviços)"
          >
            <option value="">Todos os tipos</option>
            {Object.entries(SERVICE_TYPE_LABELS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
          <select
            value={pickSort}
            onChange={(e) => setPickSort(e.target.value)}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-xs text-white focus:border-blue-400/60 focus:outline-none"
            title="Ordenar"
          >
            <option value="name-asc">Nome (A-Z)</option>
            <option value="name-desc">Nome (Z-A)</option>
            <option value="price-asc">Menor preço</option>
            <option value="price-desc">Maior preço</option>
          </select>
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-navy-100/50">
              Combos{" "}
              <span className="text-navy-100/30">({visibleCombos.length})</span>
            </p>
            <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
              {combos.length === 0 ? (
                <p className="rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/40">
                  Nenhum combo cadastrado.
                </p>
              ) : visibleCombos.length ? (
                visibleCombos.map((item) => solutionCard(item, "combo"))
              ) : (
                <p className="rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/40">
                  Nenhum combo com esses filtros.
                </p>
              )}
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-navy-100/50">
              Serviços{" "}
              <span className="text-navy-100/30">
                ({visibleServices.length})
              </span>
            </p>
            <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
              {services.length === 0 ? (
                <p className="rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/40">
                  Nenhum serviço cadastrado.
                </p>
              ) : visibleServices.length ? (
                visibleServices.map((item) => solutionCard(item, "service"))
              ) : (
                <p className="rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/40">
                  Nenhum serviço com esses filtros.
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
