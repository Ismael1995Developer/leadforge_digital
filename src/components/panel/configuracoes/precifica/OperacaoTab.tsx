"use client";

/**
 * Configurações da operação de Chamados e Projetos.
 *
 * Aba separada de "Parâmetros" de propósito: lá se compõe PREÇO (margem,
 * imposto, comissão); aqui se define COMO A OPERAÇÃO RODA (prazo de triagem,
 * horas de planejamento, garantia). Misturar as duas coisas num formulário só
 * faria salvar preço mexer em SLA.
 *
 * Tudo aqui é a fonte dos DEFAULTS de registros novos. Chamado já triado e
 * projeto já criado guardam snapshot — mudar um valor nesta tela nunca
 * repreça nem reagenda o que já passou.
 */

import { useEffect, useState } from "react";
import { Check, Loader2, Timer, FolderKanban, Coins } from "lucide-react";
import type { PricingSettingsDTO } from "@/lib/precifica/types";
import { describeApiError } from "@/lib/shared/api-errors";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

/** Minutos → horas para exibição ("90" vira "1,5"). */
function minutesToHours(minutes: number): string {
  return String(minutes / 60).replace(".", ",");
}
/** Horas digitadas → minutos inteiros. `null` quando não dá pra ler. */
function hoursToMinutes(value: string): number | null {
  const n = Number(value.replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 60);
}
function listToText(values: number[], divisor = 1): string {
  return values.map((v) => String(v / divisor).replace(".", ",")).join(", ");
}
/** "2, 3, 4" → [120, 180, 240] (com divisor 1/60). `null` se algo não é número. */
function textToList(value: string, multiplier = 1): number[] | null {
  const parts = value
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const nums = parts.map((p) => Number(p.replace(",", ".")) * multiplier);
  if (nums.some((n) => !Number.isFinite(n) || n <= 0)) return null;
  return nums.map((n) => Math.round(n));
}

interface FormState {
  hourlyRateBRL: string;
  exposureLimitBRL: string;
  triageSlaHours: string;
  triagePresetHours: string;
  estimatePresetMinutes: string;
  planningHours: string;
  planningMaxHours: string;
  taskEstimateMaxHours: string;
  planningPresetHours: string;
  betaReserveHours: string;
  betaReservePresetHours: string;
  warrantyDays: string;
  warrantyPresetDays: string;
}

function toForm(s: PricingSettingsDTO, rateCents: number | null): FormState {
  return {
    hourlyRateBRL: rateCents == null ? "" : String(rateCents / 100),
    exposureLimitBRL: String(s.ticketOpenExposureLimitCents / 100),
    triageSlaHours: String(s.ticketTriageSlaHours),
    triagePresetHours: listToText(s.ticketTriagePresetHours),
    estimatePresetMinutes: listToText(s.ticketEstimatePresetMinutes),
    planningHours: minutesToHours(s.planningDefaultMinutes),
    planningMaxHours: minutesToHours(s.planningMaxMinutes),
    taskEstimateMaxHours: minutesToHours(s.taskEstimateMaxMinutes),
    planningPresetHours: listToText(s.planningPresetMinutes, 60),
    betaReserveHours: minutesToHours(s.betaReserveDefaultMinutes),
    betaReservePresetHours: listToText(s.betaReservePresetMinutes, 60),
    warrantyDays: String(s.warrantyDefaultDays),
    warrantyPresetDays: listToText(s.warrantyPresetDays),
  };
}

function Field({
  id,
  label,
  value,
  onChange,
  hint,
  suffix,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  suffix?: string;
  placeholder?: string;
}) {
  return (
    <div>
      <label className={labelCls} htmlFor={id}>
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          className={suffix ? `${inputCls} pr-16` : inputCls}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
        {suffix && (
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-navy-100/40">
            {suffix}
          </span>
        )}
      </div>
      {hint && <p className="mt-1 text-[11px] text-navy-100/40">{hint}</p>}
    </div>
  );
}

function Group({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="mb-3 flex items-start gap-2">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-orange-300" />
        <div>
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          <p className="text-[11px] text-navy-100/50">{description}</p>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
    </section>
  );
}

const NETWORK_MESSAGE =
  "Sem resposta do servidor. Verifique a conexão e tente de novo.";

const RATES_API = "/api/painel/financeiro/faturamento-horas/configuracao";

function centsToBRL(cents: number | null): string {
  return cents == null ? "" : (cents / 100).toFixed(2).replace(".", ",");
}
/** "1.234,56" / "150" / "150.5" → centavos. Vazio = null; ilegível = NaN. */
function brlToCents(value: string): number | null {
  const v = value.trim().replace(/\s|R\$/g, "");
  if (v === "") return null;
  const normalized = v.includes(",")
    ? v.replace(/\./g, "").replace(",", ".")
    : v;
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
}

/**
 * Hora de Projeto × Hora de Chamado: padrões independentes, gravados pelo
 * Financeiro (`requireFinance`), fora do "Salvar" da operação — permissão e
 * recurso diferentes.
 */
export function ValoresPadrao() {
  const [project, setProject] = useState("");
  const [ticket, setTicket] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "denied" | "error">(
    "loading",
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(RATES_API)
      .then(async (r) => {
        if (r.status === 401 || r.status === 403) return setState("denied");
        if (!r.ok) return setState("error");
        const j = await r.json();
        setProject(centsToBRL(j.projectHourlyRateCents));
        setTicket(centsToBRL(j.ticketHourlyRateCents));
        setState("ready");
      })
      .catch(() => setState("error"));
  }, []);

  async function save() {
    setError(null);
    setSaved(false);
    const projectHourlyRateCents = brlToCents(project);
    const ticketHourlyRateCents = brlToCents(ticket);
    if (
      Number.isNaN(projectHourlyRateCents) ||
      Number.isNaN(ticketHourlyRateCents)
    ) {
      setError("Use um valor em reais maior ou igual a zero. Ex.: 150,00");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(RATES_API, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectHourlyRateCents, ticketHourlyRateCents }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(describeApiError(json));
      setProject(centsToBRL(json.projectHourlyRateCents));
      setTicket(centsToBRL(json.ticketHourlyRateCents));
      setSaved(true);
      setTimeout(() => setSaved(false), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : NETWORK_MESSAGE);
    } finally {
      setSaving(false);
    }
  }

  if (state === "loading") return null;
  if (state === "denied" || state === "error") {
    return (
      <p className="rounded-xl border border-white/10 bg-white/5 p-4 text-xs text-navy-100/50">
        {state === "denied"
          ? "Valores padrão por hora: disponível só para quem opera o Financeiro deste espaço."
          : "Não foi possível carregar os valores padrão por hora."}
      </p>
    );
  }

  return (
    <Group
      icon={Coins}
      title="Valores padrão"
      description="Hora de Projeto e Hora de Chamado são independentes. Vazio ou 0 = não configurado (vale o valor/hora legado do espaço)."
    >
      <Field
        id="op-project-rate"
        label="Hora de Projeto"
        value={project}
        onChange={setProject}
        suffix="R$/hora"
        placeholder="não configurado"
        hint="Valor padrão usado quando não houver taxa mais específica."
      />
      <Field
        id="op-ticket-rate"
        label="Hora de Chamado"
        value={ticket}
        onChange={setTicket}
        suffix="R$/hora"
        placeholder="não configurado"
        hint="Valor padrão sugerido/congelado na triagem do chamado."
      />
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300 sm:col-span-2"
        >
          {error}
        </div>
      )}
      <div className="flex items-center gap-3 sm:col-span-2">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-navy-950 transition-colors hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}
          Salvar valores padrão
        </button>
        {saved && (
          <span className="text-xs text-emerald-300">Valores salvos!</span>
        )}
      </div>
    </Group>
  );
}

export function OperacaoTab() {
  const [form, setForm] = useState<FormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setLoadError(null);
    Promise.all([
      fetch("/api/painel/precifica/settings").then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/painel/jornada/financeiro/faturavel").then((r) =>
        r.ok ? r.json() : null,
      ),
    ])
      .then(([s, f]) => {
        if (!s?.settings) {
          setLoadError("Não foi possível carregar as configurações.");
          return;
        }
        setForm(toForm(s.settings, f?.rate?.billableCentsPerHour ?? null));
      })
      .catch(() => setLoadError(NETWORK_MESSAGE))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const set = (key: keyof FormState, value: string) =>
    setForm((f) => (f ? { ...f, [key]: value } : f));

  async function save() {
    if (!form) return;
    setError(null);
    setSaved(false);

    // Converte e valida ANTES de qualquer requisição: um payload meio válido
    // gravaria metade das configurações e deixaria a outra metade antiga.
    const planning = hoursToMinutes(form.planningHours);
    const planningMax = hoursToMinutes(form.planningMaxHours);
    const taskEstimateMax = hoursToMinutes(form.taskEstimateMaxHours);
    const betaReserve = hoursToMinutes(form.betaReserveHours);
    const exposure = Number(form.exposureLimitBRL.replace(",", "."));
    const triageSla = Number(form.triageSlaHours);
    const warranty = Number(form.warrantyDays);
    const triagePresets = textToList(form.triagePresetHours);
    const estimatePresets = textToList(form.estimatePresetMinutes);
    const planningPresets = textToList(form.planningPresetHours, 60);
    const betaPresets = textToList(form.betaReservePresetHours, 60);
    const warrantyPresets = textToList(form.warrantyPresetDays);

    if (
      planning == null ||
      planningMax == null ||
      taskEstimateMax == null ||
      betaReserve == null ||
      !Number.isFinite(exposure) ||
      exposure <= 0 ||
      !Number.isInteger(triageSla) ||
      triageSla <= 0 ||
      !Number.isInteger(warranty) ||
      warranty <= 0 ||
      !triagePresets ||
      !estimatePresets ||
      !planningPresets ||
      !betaPresets ||
      !warrantyPresets
    ) {
      setError("Revise os campos: use números maiores que zero.");
      return;
    }
    if (planning > planningMax) {
      setError(
        "As horas padrão de planejamento não podem passar do máximo permitido.",
      );
      return;
    }

    const rateBRL =
      form.hourlyRateBRL.trim() === ""
        ? null
        : Number(form.hourlyRateBRL.replace(",", "."));
    if (rateBRL != null && (!Number.isFinite(rateBRL) || rateBRL <= 0)) {
      setError("O valor/hora precisa ser maior que zero.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/painel/precifica/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticketOpenExposureLimitCents: Math.round(exposure * 100),
          ticketTriageSlaHours: triageSla,
          ticketTriagePresetHours: triagePresets,
          ticketEstimatePresetMinutes: estimatePresets,
          planningDefaultMinutes: planning,
          planningMaxMinutes: planningMax,
          taskEstimateMaxMinutes: taskEstimateMax,
          planningPresetMinutes: planningPresets,
          betaReserveDefaultMinutes: betaReserve,
          betaReservePresetMinutes: betaPresets,
          warrantyDefaultDays: warranty,
          warrantyPresetDays: warrantyPresets,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(describeApiError(json));

      // Valor/hora é outro recurso (BillableRate, com vigência própria): só
      // grava quando o admin digitou algo, e nunca some junto do resto.
      if (rateBRL != null) {
        const rateRes = await fetch(
          "/api/painel/jornada/financeiro/faturavel",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              scope: "SPACE",
              billableCentsPerHour: Math.round(rateBRL * 100),
              effectiveFrom: new Date().toISOString(),
            }),
          },
        );
        const rateJson = await rateRes.json().catch(() => ({}));
        if (!rateRes.ok) {
          throw new Error(
            rateJson.error ||
              "Configurações salvas, mas o valor/hora não pôde ser gravado.",
          );
        }
      }

      setForm(toForm(json.settings, rateBRL == null ? null : rateBRL * 100));
      setSaved(true);
      setTimeout(() => setSaved(false), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : NETWORK_MESSAGE);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <p className="text-sm text-navy-100/40">Carregando configurações…</p>
    );
  }
  if (loadError || !form) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
        <p className="text-sm text-red-300">
          {loadError ?? "Não foi possível carregar as configurações."}
        </p>
        <button
          type="button"
          onClick={load}
          className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5"
        >
          Tentar de novo
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-navy-100/50">
        Estes valores são o padrão de <strong>registros novos</strong>. Chamado
        já triado e projeto já criado guardam o valor da época — alterar aqui
        nunca reprecifica nem reagenda o que já passou.
      </p>

      <ValoresPadrao />

      <Group
        icon={Coins}
        title="Valor/hora e exposição"
        description="Base de cálculo dos chamados faturáveis deste espaço."
      >
        <Field
          id="op-rate"
          label="Valor/hora do espaço (legado)"
          value={form.hourlyRateBRL}
          onChange={(v) => set("hourlyRateBRL", v)}
          suffix="R$/h"
          placeholder="não configurado"
          hint="Usado só quando a Hora de Projeto ou a Hora de Chamado não estiver configurada."
        />
        <Field
          id="op-exposure"
          label="Limite de chamados abertos"
          value={form.exposureLimitBRL}
          onChange={(v) => set("exposureLimitBRL", v)}
          suffix="R$"
          hint={`Acima disso a triagem exige aprovação do cliente. Hoje: ${brl.format(
            Number(form.exposureLimitBRL.replace(",", ".")) || 0,
          )}.`}
        />
      </Group>

      <Group
        icon={Timer}
        title="Triagem do chamado"
        description="Prazo para analisar um chamado recém-aberto."
      >
        <Field
          id="op-sla"
          label="Prazo de triagem"
          value={form.triageSlaHours}
          onChange={(v) => set("triageSlaHours", v)}
          suffix="horas"
        />
        <Field
          id="op-sla-presets"
          label="Opções de prazo"
          value={form.triagePresetHours}
          onChange={(v) => set("triagePresetHours", v)}
          suffix="horas"
          hint="Separe por vírgula. Ex.: 4, 8, 24, 48"
        />
        <Field
          id="op-estimate-presets"
          label="Opções de estimativa do chamado"
          value={form.estimatePresetMinutes}
          onChange={(v) => set("estimatePresetMinutes", v)}
          suffix="min"
          hint="Em MINUTOS, separados por vírgula. Ex.: 30, 60, 120, 180, 240"
        />
      </Group>

      <Group
        icon={FolderKanban}
        title="Projetos"
        description="Planejamento, reserva de correção do Beta e garantia."
      >
        <Field
          id="op-planning"
          label="Planejamento padrão"
          value={form.planningHours}
          onChange={(v) => set("planningHours", v)}
          suffix="horas"
        />
        <Field
          id="op-planning-max"
          label="Planejamento máximo"
          value={form.planningMaxHours}
          onChange={(v) => set("planningMaxHours", v)}
          suffix="horas"
          hint="Teto que a criação de projeto aceita."
        />
        <Field
          id="op-task-estimate-max"
          label="Estimativa máxima por tarefa"
          value={form.taskEstimateMaxHours}
          onChange={(v) => set("taskEstimateMaxHours", v)}
          suffix="horas"
          hint="Teto de cada tarefa, nos modelos e na criação de projeto."
        />
        <Field
          id="op-planning-presets"
          label="Opções de planejamento"
          value={form.planningPresetHours}
          onChange={(v) => set("planningPresetHours", v)}
          suffix="horas"
          hint="Separe por vírgula. Ex.: 2, 3, 4, 5"
        />
        <Field
          id="op-beta"
          label="Reserva do Beta"
          value={form.betaReserveHours}
          onChange={(v) => set("betaReserveHours", v)}
          suffix="horas"
          hint="Horas de correção já previstas no projeto."
        />
        <Field
          id="op-beta-presets"
          label="Opções de reserva do Beta"
          value={form.betaReservePresetHours}
          onChange={(v) => set("betaReservePresetHours", v)}
          suffix="horas"
          hint="Separe por vírgula. Ex.: 1, 2, 3, 4"
        />
        <Field
          id="op-warranty"
          label="Garantia após o Beta"
          value={form.warrantyDays}
          onChange={(v) => set("warrantyDays", v)}
          suffix="dias"
        />
        <Field
          id="op-warranty-presets"
          label="Opções de garantia"
          value={form.warrantyPresetDays}
          onChange={(v) => set("warrantyPresetDays", v)}
          suffix="dias"
          hint="Separe por vírgula. Ex.: 15, 30, 60, 90"
        />
      </Group>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300"
        >
          {error}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-navy-950 transition-colors hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Check className="h-4 w-4" />
          )}
          Salvar
        </button>
        {saved && <span className="text-xs text-emerald-300">Salvo!</span>}
      </div>
    </div>
  );
}
