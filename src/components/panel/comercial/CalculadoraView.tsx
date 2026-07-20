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
interface ComplexityRef extends Ref {
  scoreMax: number | null;
}
interface SlaRef extends Ref {
  requiresApproval: boolean;
}
interface Options {
  technicalAreas: Ref[];
  complexityProfiles: ComplexityRef[];
  slaProfiles: SlaRef[];
  paymentMethods: Ref[];
}
interface ClientRef {
  id: string;
  companyName: string;
}

type PriceTier = "minimo" | "recomendado" | "premium";
type TrafficModality = "" | "fixa" | "hibrida";

interface TrafficResultDTO {
  modalidade: "fixa" | "hibrida";
  baseMonthly: number;
  managementFromMedia: number;
  minViable: number;
  monthlyFinal: number;
  mediaInvestment: number;
  performanceBonus: number;
  exceedsCeiling: boolean;
}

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
  traffic: TrafficResultDTO | null;
  deadline: {
    requestedDays: number | null;
    minimumDeliveryDays: number | null;
    tooShort: boolean;
    slaRequiresApproval: boolean;
  };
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
  requestedDays: string;
  // Gestão de tráfego (§13)
  trafficMode: TrafficModality;
  mediaInvestment: string;
  managementPercent: string; // em %
  mediaCeiling: string;
  performanceBonus: string;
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
  requestedDays: "",
  trafficMode: "",
  mediaInvestment: "",
  managementPercent: "",
  mediaCeiling: "",
  performanceBonus: "",
};

/** Critérios do questionário de complexidade (§10.1) — nota 1-3 cada. */
const COMPLEXITY_CRITERIA = [
  "Nível de personalização",
  "Quantidade de canais/páginas",
  "Quantidade de integrações",
  "Nº de responsáveis pela aprovação",
  "Risco técnico / sensibilidade dos dados",
];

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
  // Questionário de complexidade (§10.1): 5 critérios, nota 1-3.
  const [showQuiz, setShowQuiz] = useState(false);
  const [quiz, setQuiz] = useState<number[]>([1, 1, 1, 1, 1]);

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

  // Score médio do questionário e perfil de complexidade correspondente (§10.2):
  // menor perfil cujo scoreMax >= média (ordenados por scoreMax).
  const quizAvg = quiz.reduce((s, n) => s + n, 0) / quiz.length;
  const quizProfile = (() => {
    if (!showQuiz || !options) return null;
    const withScore = options.complexityProfiles
      .filter((c) => c.scoreMax != null)
      .sort((a, b) => (a.scoreMax ?? 0) - (b.scoreMax ?? 0));
    return (
      withScore.find((c) => quizAvg <= (c.scoreMax ?? 0)) ??
      withScore[withScore.length - 1] ??
      null
    );
  })();
  // Complexidade efetiva: o questionário (quando ligado) sobrepõe o dropdown.
  const effectiveComplexityId =
    showQuiz && quizProfile ? quizProfile.id : form.complexityId;

  const buildSim = useCallback(
    () => ({
      clientId: form.clientId || undefined,
      serviceId: form.serviceId || undefined,
      hours: form.hours ? Number(form.hours) : undefined,
      technicalAreaId: form.technicalAreaId || undefined,
      complexityId: effectiveComplexityId || undefined,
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
      requestedDays: form.requestedDays
        ? Number(form.requestedDays)
        : undefined,
      traffic: form.trafficMode
        ? {
            modalidade: form.trafficMode,
            mediaInvestment: form.mediaInvestment
              ? currencyToNumber(form.mediaInvestment)
              : undefined,
            managementPercent: form.managementPercent
              ? Number(form.managementPercent) / 100
              : undefined,
            mediaCeiling: form.mediaCeiling
              ? currencyToNumber(form.mediaCeiling)
              : undefined,
            performanceBonus: form.performanceBonus
              ? currencyToNumber(form.performanceBonus)
              : undefined,
          }
        : undefined,
    }),
    [form, effectiveComplexityId],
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
            <div className="mb-1 flex items-center justify-between">
              <label className={labelCls + " mb-0"}>Complexidade</label>
              <button
                type="button"
                onClick={() => setShowQuiz((v) => !v)}
                className="text-[10px] font-medium text-orange-300 hover:underline"
              >
                {showQuiz ? "Manual" : "Questionário"}
              </button>
            </div>
            {showQuiz ? (
              <div
                className={`${inputCls} flex items-center justify-between !py-1.5`}
              >
                <span className="text-[11px] text-navy-100/50">
                  Média {quizAvg.toFixed(2)}
                </span>
                <span className="text-sm font-medium text-orange-300">
                  {quizProfile?.name ?? "—"}
                </span>
              </div>
            ) : (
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
            )}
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
                  {s.requiresApproval ? " ⚠" : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Questionário de complexidade (§10.1) */}
        {showQuiz && (
          <div className="rounded-xl border border-white/10 bg-navy-950/40 p-3">
            <p className="mb-2 text-[11px] font-medium text-navy-100/60">
              Complexidade — 5 critérios (1 Baixa · 2 Média · 3 Alta)
            </p>
            <div className="space-y-1.5">
              {COMPLEXITY_CRITERIA.map((label, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="text-[11px] text-navy-100/60">{label}</span>
                  <div className="flex gap-1">
                    {[1, 2, 3].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() =>
                          setQuiz((q) => q.map((v, j) => (j === i ? n : v)))
                        }
                        className={`h-6 w-6 rounded text-xs font-medium ${
                          quiz[i] === n
                            ? "bg-orange-500 text-white"
                            : "bg-white/5 text-navy-100/60 hover:bg-white/10"
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Prazo solicitado (§12.2) */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={labelCls}>Prazo solicitado (dias)</label>
            <input
              type="number"
              min="0"
              className={inputCls}
              placeholder="opcional"
              value={form.requestedDays}
              onChange={(e) => set("requestedDays", e.target.value)}
            />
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

        {/* Gestão de tráfego (§13) */}
        <div className="rounded-xl border border-white/10 bg-navy-950/40 p-3">
          <label className={labelCls}>Modalidade de tráfego (opcional)</label>
          <select
            className={inputCls}
            value={form.trafficMode}
            onChange={(e) =>
              set("trafficMode", e.target.value as TrafficModality)
            }
          >
            <option value="" className="bg-navy-950">
              — não é gestão de tráfego
            </option>
            <option value="fixa" className="bg-navy-950">
              Fixa (mensalidade + mídia separada)
            </option>
            <option value="hibrida" className="bg-navy-950">
              Híbrida (mensalidade-base + % da mídia)
            </option>
          </select>
          {form.trafficMode && (
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Investimento em mídia</label>
                <CurrencyInput
                  value={form.mediaInvestment}
                  onChange={(v) => set("mediaInvestment", v)}
                />
              </div>
              {form.trafficMode === "hibrida" ? (
                <div>
                  <label className={labelCls}>% de gestão sobre a mídia</label>
                  <div className="relative">
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="100"
                      className={`${inputCls} pr-8`}
                      value={form.managementPercent}
                      onChange={(e) => set("managementPercent", e.target.value)}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-navy-100/40">
                      %
                    </span>
                  </div>
                </div>
              ) : (
                <div>
                  <label className={labelCls}>Faixa máx. de mídia</label>
                  <CurrencyInput
                    value={form.mediaCeiling}
                    onChange={(v) => set("mediaCeiling", v)}
                  />
                </div>
              )}
              <div>
                <label className={labelCls}>Bônus performance (opcional)</label>
                <CurrencyInput
                  value={form.performanceBonus}
                  onChange={(v) => set("performanceBonus", v)}
                />
              </div>
            </div>
          )}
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
                  {result.effectiveMargin < result.margins.minima
                    ? `A margem final (${pct(result.effectiveMargin)}) está abaixo da mínima (${pct(result.margins.minima)}). `
                    : ""}
                  {result.deadline.slaRequiresApproval
                    ? "SLA crítico selecionado. "
                    : ""}
                  {result.deadline.tooShort
                    ? "Prazo abaixo do mínimo técnico. "
                    : ""}
                  Esta proposta exige aprovação administrativa.
                </span>
              </div>
            )}

            {/* Validação de prazo (§12.2) */}
            {result.deadline.tooShort && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-sm text-amber-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Prazo solicitado ({result.deadline.requestedDays} dias) abaixo
                  do mínimo técnico ({result.deadline.minimumDeliveryDays} dias)
                  — prazo sujeito à análise de disponibilidade.
                </span>
              </div>
            )}

            {/* Gestão de tráfego (§13) */}
            {result.traffic && (
              <div className="rounded-xl border border-cyan-400/20 bg-cyan-500/5 p-4">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-cyan-200/70">
                  Gestão de tráfego —{" "}
                  {result.traffic.modalidade === "hibrida" ? "Híbrida" : "Fixa"}
                </p>
                <div className="flex items-end justify-between">
                  <div>
                    <p className="text-[11px] text-navy-100/50">
                      Mensalidade final
                    </p>
                    <p className="text-2xl font-bold text-cyan-200">
                      {brl.format(result.traffic.monthlyFinal)}
                    </p>
                  </div>
                  <div className="text-right text-[11px] text-navy-100/50">
                    <p>
                      Base {brl.format(result.traffic.baseMonthly)}
                      {result.traffic.managementFromMedia > 0 &&
                        ` + mídia ${brl.format(result.traffic.managementFromMedia)}`}
                      {result.traffic.performanceBonus > 0 &&
                        ` + bônus ${brl.format(result.traffic.performanceBonus)}`}
                    </p>
                    <p>
                      Investimento em mídia:{" "}
                      {brl.format(result.traffic.mediaInvestment)} (separado)
                    </p>
                  </div>
                </div>
                {result.traffic.exceedsCeiling && (
                  <p className="mt-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
                    Investimento acima da faixa máxima — considere migrar para a
                    modalidade híbrida ou aplicar um adicional.
                  </p>
                )}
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
