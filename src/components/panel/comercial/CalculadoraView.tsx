"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Calculator, Loader2, ShieldAlert, Info, FileText } from "lucide-react";
import { CurrencyInput } from "@/components/panel/shared/CurrencyField";
import { currencyToNumber } from "@/lib/currency";
import type { ServiceDTO } from "@/lib/comercial/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const pct = (f: number) =>
  `${(f * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

interface Ref {
  id: string;
  name: string;
}
interface Options {
  technicalAreas: Ref[];
  complexityProfiles: Ref[];
  slaProfiles: Ref[];
  paymentMethods: Ref[];
}
interface ClientRef {
  id: string;
  companyName: string;
}

type PriceTier = "minimo" | "recomendado" | "premium";

interface SimResult {
  hours: number;
  hourlyCost: number;
  laborCost: number;
  adjustedCost: number;
  directCosts: number;
  thirdPartyCosts: number;
  preliminaryCost: number;
  reserve: number;
  totalCost: number;
  margins: { minima: number; padrao: number; premium: number };
  taxRate: number;
  commission: number;
  financialFee: number;
  slaPct: number;
  prices: { minimo: number; recomendado: number; premium: number };
  selectedTier: PriceTier;
  selectedPrice: number;
  discount: number;
  finalPrice: number;
  effectiveMargin: number;
  requiresApproval: boolean;
  clientName: string | null;
  serviceName: string | null;
  context: {
    areaName: string | null;
    complexityName: string | null;
    slaName: string | null;
    paymentName: string | null;
    baseCostPerHour: number;
  };
}

interface FormState {
  clientId: string;
  serviceId: string;
  hours: string;
  technicalAreaId: string;
  complexityId: string;
  slaId: string;
  paymentMethodId: string;
  directCosts: string;
  thirdPartyCosts: string;
  discount: string;
  selectedTier: PriceTier;
}

const EMPTY_FORM: FormState = {
  clientId: "",
  serviceId: "",
  hours: "",
  technicalAreaId: "",
  complexityId: "",
  slaId: "",
  paymentMethodId: "",
  directCosts: "",
  thirdPartyCosts: "",
  discount: "",
  selectedTier: "recomendado",
};

/** Card de preço (mínimo/recomendado/premium) selecionável. */
function PriceCard({
  label,
  value,
  hint,
  active,
  accent,
  onClick,
}: {
  label: string;
  value: number;
  hint: string;
  active: boolean;
  accent: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border p-4 text-left transition-colors ${
        active
          ? `${accent} ring-2 ring-orange-400/40`
          : "border-white/10 bg-white/5 hover:bg-white/10"
      }`}
    >
      <p className="text-[11px] uppercase tracking-wide text-navy-100/50">
        {label}
      </p>
      <p className="mt-1 text-xl font-bold text-white">{brl.format(value)}</p>
      <p className="mt-0.5 text-[11px] text-navy-100/40">{hint}</p>
    </button>
  );
}

export function CalculadoraView() {
  const router = useRouter();
  const [clients, setClients] = useState<ClientRef[]>([]);
  const [services, setServices] = useState<ServiceDTO[]>([]);
  const [options, setOptions] = useState<Options | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [result, setResult] = useState<SimResult | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposalTitle, setProposalTitle] = useState("");
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    fetch("/api/painel/clientes?page=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.clients && setClients(j.clients));
    fetch("/api/painel/servicos")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.services && setServices(j.services));
    fetch("/api/painel/precifica/opcoes")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setOptions(j));
  }, []);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  // Ao escolher um serviço, herda os defaults do motor (editáveis).
  const onServiceChange = (serviceId: string) => {
    const s = services.find((x) => x.id === serviceId);
    setForm((f) => ({
      ...f,
      serviceId,
      hours: s?.defaultHours != null ? String(s.defaultHours) : f.hours,
      technicalAreaId: s?.technicalAreaId ?? f.technicalAreaId,
      complexityId: s?.complexityId ?? f.complexityId,
      slaId: s?.slaId ?? f.slaId,
      directCosts:
        s?.directCosts != null
          ? s.directCosts.toLocaleString("pt-BR", {
              minimumFractionDigits: 2,
            })
          : f.directCosts,
    }));
  };

  const buildSim = useCallback(
    () => ({
      clientId: form.clientId || undefined,
      serviceId: form.serviceId || undefined,
      hours: form.hours ? Number(form.hours) : undefined,
      technicalAreaId: form.technicalAreaId || undefined,
      complexityId: form.complexityId || undefined,
      slaId: form.slaId || undefined,
      paymentMethodId: form.paymentMethodId || undefined,
      directCosts: form.directCosts
        ? currencyToNumber(form.directCosts)
        : undefined,
      thirdPartyCosts: form.thirdPartyCosts
        ? currencyToNumber(form.thirdPartyCosts)
        : undefined,
      discount: form.discount ? currencyToNumber(form.discount) : undefined,
      selectedTier: form.selectedTier,
    }),
    [form],
  );

  const calcular = useCallback(async () => {
    setCalculating(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/precifica/simular", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSim()),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao calcular");
      setResult(json.result);
      // Prefill do título da proposta.
      const svc = services.find((s) => s.id === form.serviceId);
      setProposalTitle(
        (json.result.serviceName as string) ||
          svc?.name ||
          "Proposta comercial",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao calcular");
      setResult(null);
    } finally {
      setCalculating(false);
    }
  }, [buildSim, services, form.serviceId]);

  const gerarProposta = useCallback(async () => {
    if (!proposalTitle.trim()) return;
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/propostas/from-quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: proposalTitle.trim(), sim: buildSim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao gerar proposta");
      router.push(`/dashboard/propostas/${json.proposal.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao gerar proposta");
      setGenerating(false);
    }
  }, [proposalTitle, buildSim, router]);

  // Recalcula ao trocar de faixa quando já há resultado.
  const selectTier = (tier: PriceTier) => {
    set("selectedTier", tier);
    if (result) {
      setForm((f) => ({ ...f, selectedTier: tier }));
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
      {/* ---------------- Nova simulação ---------------- */}
      <div className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5">
        <div className="flex items-center gap-2">
          <Calculator className="h-5 w-5 text-orange-300" />
          <h2 className="font-semibold text-white">Nova simulação</h2>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls}>Cliente</label>
            <select
              className={inputCls}
              value={form.clientId}
              onChange={(e) => set("clientId", e.target.value)}
            >
              <option value="" className="bg-navy-950">
                — (opcional)
              </option>
              {clients.map((c) => (
                <option key={c.id} value={c.id} className="bg-navy-950">
                  {c.companyName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Serviço (herda os padrões)</label>
            <select
              className={inputCls}
              value={form.serviceId}
              onChange={(e) => onServiceChange(e.target.value)}
            >
              <option value="" className="bg-navy-950">
                — (manual)
              </option>
              {services.map((s) => (
                <option key={s.id} value={s.id} className="bg-navy-950">
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <label className={labelCls}>Horas *</label>
            <input
              type="number"
              step="0.5"
              min="0"
              className={inputCls}
              placeholder="0"
              value={form.hours}
              onChange={(e) => set("hours", e.target.value)}
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label className={labelCls}>Área técnica</label>
            <select
              className={inputCls}
              value={form.technicalAreaId}
              onChange={(e) => set("technicalAreaId", e.target.value)}
            >
              <option value="" className="bg-navy-950">
                — base
              </option>
              {options?.technicalAreas.map((a) => (
                <option key={a.id} value={a.id} className="bg-navy-950">
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Complexidade</label>
            <select
              className={inputCls}
              value={form.complexityId}
              onChange={(e) => set("complexityId", e.target.value)}
            >
              <option value="" className="bg-navy-950">
                — 1,0×
              </option>
              {options?.complexityProfiles.map((c) => (
                <option key={c.id} value={c.id} className="bg-navy-950">
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>SLA</label>
            <select
              className={inputCls}
              value={form.slaId}
              onChange={(e) => set("slaId", e.target.value)}
            >
              <option value="" className="bg-navy-950">
                — 0%
              </option>
              {options?.slaProfiles.map((s) => (
                <option key={s.id} value={s.id} className="bg-navy-950">
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={labelCls}>Custos diretos</label>
            <CurrencyInput
              value={form.directCosts}
              onChange={(v) => set("directCosts", v)}
            />
          </div>
          <div>
            <label className={labelCls}>Custos de terceiros</label>
            <CurrencyInput
              value={form.thirdPartyCosts}
              onChange={(v) => set("thirdPartyCosts", v)}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={labelCls}>Forma de pagamento</label>
            <select
              className={inputCls}
              value={form.paymentMethodId}
              onChange={(e) => set("paymentMethodId", e.target.value)}
            >
              <option value="" className="bg-navy-950">
                — sem taxa
              </option>
              {options?.paymentMethods.map((p) => (
                <option key={p.id} value={p.id} className="bg-navy-950">
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Desconto (R$)</label>
            <CurrencyInput
              value={form.discount}
              onChange={(v) => set("discount", v)}
            />
          </div>
        </div>

        {error && (
          <p className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={calcular}
          disabled={calculating || !form.hours}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] disabled:opacity-50"
        >
          {calculating ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Calculator className="h-4 w-4" />
          )}
          Calcular
        </button>
      </div>

      {/* ---------------- Resultado do cálculo ---------------- */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
        {!result ? (
          <div className="flex h-full min-h-[300px] flex-col items-center justify-center text-center text-sm text-navy-100/40">
            <Calculator className="mb-3 h-10 w-10 text-navy-100/20" />
            Preencha a simulação e clique em <b className="mx-1">
              Calcular
            </b>{" "}
            para ver o preço mínimo, recomendado e premium.
          </div>
        ) : (
          <div className="space-y-5">
            <div>
              <h2 className="font-semibold text-white">Resultado do cálculo</h2>
              <p className="text-[11px] text-navy-100/40">
                {result.serviceName ?? "Serviço manual"}
                {result.clientName ? ` · ${result.clientName}` : ""}
              </p>
            </div>

            {/* 3 preços */}
            <div className="grid grid-cols-3 gap-3">
              <PriceCard
                label="Mínimo"
                value={result.prices.minimo}
                hint={`margem ${pct(result.margins.minima)}`}
                active={result.selectedTier === "minimo"}
                accent="border-red-400/30 bg-red-500/10"
                onClick={() => selectTier("minimo")}
              />
              <PriceCard
                label="Recomendado"
                value={result.prices.recomendado}
                hint={`margem ${pct(result.margins.padrao)}`}
                active={result.selectedTier === "recomendado"}
                accent="border-emerald-400/30 bg-emerald-500/10"
                onClick={() => selectTier("recomendado")}
              />
              <PriceCard
                label="Premium"
                value={result.prices.premium}
                hint={`margem ${pct(result.margins.premium)}`}
                active={result.selectedTier === "premium"}
                accent="border-cyan-400/30 bg-cyan-500/10"
                onClick={() => selectTier("premium")}
              />
            </div>
            {result && (
              <p className="-mt-2 text-[11px] text-navy-100/40">
                Clique numa faixa e recalcule para aplicar o desconto sobre ela.
              </p>
            )}

            {/* Preço final + margem */}
            <div className="rounded-xl border border-orange-400/30 bg-orange-500/10 p-4">
              <div className="flex items-end justify-between">
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-orange-200/70">
                    Preço final ({result.selectedTier})
                  </p>
                  <p className="mt-0.5 text-2xl font-bold text-orange-100">
                    {brl.format(result.finalPrice)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-orange-200/70">Margem final</p>
                  <p
                    className={`text-lg font-bold ${
                      result.requiresApproval
                        ? "text-red-300"
                        : "text-emerald-300"
                    }`}
                  >
                    {pct(result.effectiveMargin)}
                  </p>
                </div>
              </div>
              {result.discount > 0 && (
                <p className="mt-1 text-[11px] text-orange-200/60">
                  Desconto de {brl.format(result.discount)} sobre{" "}
                  {brl.format(result.selectedPrice)}.
                </p>
              )}
            </div>

            {result.requiresApproval && (
              <div className="flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-sm text-red-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  A margem final ({pct(result.effectiveMargin)}) está abaixo da
                  mínima ({pct(result.margins.minima)}). Esta proposta exige
                  aprovação administrativa.
                </span>
              </div>
            )}

            {/* Detalhamento interno */}
            <div className="rounded-xl border border-white/10 bg-navy-950/40 p-4">
              <p className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-navy-100/50">
                <Info className="h-3.5 w-3.5" /> Detalhamento interno
              </p>
              <dl className="space-y-1.5 text-sm">
                <Row
                  label={`Mão de obra (${result.hours}h × ${brl.format(result.hourlyCost)})`}
                  value={brl.format(result.laborCost)}
                />
                {result.context.complexityName && (
                  <Row
                    label={`Após complexidade (${result.context.complexityName})`}
                    value={brl.format(result.adjustedCost)}
                  />
                )}
                {result.directCosts > 0 && (
                  <Row
                    label="Custos diretos"
                    value={brl.format(result.directCosts)}
                  />
                )}
                {result.thirdPartyCosts > 0 && (
                  <Row
                    label="Custos de terceiros"
                    value={brl.format(result.thirdPartyCosts)}
                  />
                )}
                <Row
                  label={`Reserva operacional`}
                  value={brl.format(result.reserve)}
                />
                <Row
                  label="Custo total"
                  value={brl.format(result.totalCost)}
                  strong
                />
                <div className="my-1 border-t border-white/5" />
                <Row label="Impostos" value={pct(result.taxRate)} />
                {result.commission > 0 && (
                  <Row label="Comissão" value={pct(result.commission)} />
                )}
                {result.financialFee > 0 && (
                  <Row
                    label={`Taxa financeira (${result.context.paymentName ?? "pgto"})`}
                    value={pct(result.financialFee)}
                  />
                )}
                {result.slaPct > 0 && (
                  <Row
                    label={`Adicional de SLA (${result.context.slaName ?? ""})`}
                    value={pct(result.slaPct)}
                  />
                )}
                <Row
                  label="Custo-base por hora"
                  value={brl.format(result.context.baseCostPerHour)}
                />
              </dl>
            </div>

            {/* Gerar proposta a partir do cálculo */}
            <div className="rounded-xl border border-white/10 bg-navy-950/40 p-4">
              <p className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-navy-100/50">
                <FileText className="h-3.5 w-3.5" /> Gerar proposta
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  className={`${inputCls} flex-1`}
                  placeholder="Título da proposta"
                  value={proposalTitle}
                  onChange={(e) => setProposalTitle(e.target.value)}
                />
                <button
                  type="button"
                  onClick={gerarProposta}
                  disabled={generating || !proposalTitle.trim()}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow disabled:opacity-50"
                >
                  {generating ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileText className="h-4 w-4" />
                  )}
                  Gerar proposta
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-navy-100/40">
                Congela o cálculo ({result.selectedTier},{" "}
                {brl.format(result.finalPrice)}) na proposta.
                {result.requiresApproval &&
                  " Vai marcada como pendente de aprovação (margem abaixo da mínima)."}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-navy-100/50">{label}</dt>
      <dd className={strong ? "font-semibold text-white" : "text-navy-100/70"}>
        {value}
      </dd>
    </div>
  );
}
