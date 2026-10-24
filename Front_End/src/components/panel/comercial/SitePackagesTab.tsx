"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Plus,
  Pencil,
  Copy,
  Eye,
  EyeOff,
  ArrowUp,
  ArrowDown,
  ExternalLink,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { formatCurrencyValue, currencyToNumber } from "@backend/lib/currency";
import {
  SITE_PACKAGE_CATEGORIES,
  SITE_PACKAGE_CATEGORY_LABELS,
  SITE_PACKAGE_PLACEMENTS,
  SITE_PACKAGE_PLACEMENT_LABELS,
  SITE_PACKAGE_BILLING_PERIODS,
  SITE_PACKAGE_BILLING_PERIOD_LABELS,
  SITE_PACKAGE_CTA_TYPES,
  SITE_PACKAGE_CTA_TYPE_LABELS,
  type SitePackageDTO,
  type SitePackageCategory,
  type SitePackagePlacement,
  type SitePackageBillingPeriod,
  type SitePackageCtaType,
} from "@backend/lib/sitePackages/types";
import type { ComercialTabStat } from "@backend/lib/comercial/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";
const selectCls = inputCls;

interface ComboOption {
  id: string;
  name: string;
  idealPrice: number | null;
}

interface FormState {
  category: SitePackageCategory;
  placements: SitePackagePlacement[];
  name: string;
  shortDescription: string;
  commercialDescription: string;
  comboId: string;
  useComboPrice: boolean;
  priceOverride: string; // moeda mascarada
  pricePeriod: SitePackageBillingPeriod;
  pricePerUser: string;
  minUsers: string;
  priceNote: string;
  badge: string;
  highlighted: boolean;
  ctaLabel: string;
  ctaType: SitePackageCtaType;
  destinationUrl: string;
  trialDays: string;
  benefits: string[];
  tools: string[];
  additionalText: string;
  active: boolean;
}

const EMPTY: FormState = {
  category: "WHATSAPP_IA",
  placements: ["WHATSAPP_AI"],
  name: "",
  shortDescription: "",
  commercialDescription: "",
  comboId: "",
  useComboPrice: false,
  priceOverride: "",
  pricePeriod: "MONTHLY",
  pricePerUser: "",
  minUsers: "",
  priceNote: "",
  badge: "",
  highlighted: false,
  ctaLabel: "",
  ctaType: "PROPOSAL",
  destinationUrl: "",
  trialDays: "",
  benefits: [],
  tools: [],
  additionalText: "",
  active: true,
};

function dtoToForm(p: SitePackageDTO): FormState {
  return {
    category: p.category,
    placements: p.placements,
    name: p.name,
    shortDescription: p.shortDescription ?? "",
    commercialDescription: p.commercialDescription ?? "",
    comboId: p.comboId ?? "",
    useComboPrice: p.useComboPrice,
    priceOverride:
      p.priceOverride != null ? formatCurrencyValue(p.priceOverride) : "",
    pricePeriod: p.pricePeriod,
    pricePerUser:
      p.pricePerUser != null ? formatCurrencyValue(p.pricePerUser) : "",
    minUsers: p.minUsers != null ? String(p.minUsers) : "",
    priceNote: p.priceNote ?? "",
    badge: p.badge ?? "",
    highlighted: p.highlighted,
    ctaLabel: p.ctaLabel,
    ctaType: p.ctaType,
    destinationUrl: p.destinationUrl ?? "",
    trialDays: p.trialDays != null ? String(p.trialDays) : "",
    benefits: p.benefits,
    tools: p.tools,
    additionalText: p.additionalText ?? "",
    active: p.active,
  };
}

function formToPayload(f: FormState) {
  return {
    category: f.category,
    placements: f.placements,
    name: f.name.trim(),
    shortDescription: f.shortDescription.trim() || undefined,
    commercialDescription: f.commercialDescription.trim() || undefined,
    comboId: f.comboId || undefined,
    useComboPrice: f.useComboPrice,
    priceOverride: f.priceOverride
      ? currencyToNumber(f.priceOverride)
      : undefined,
    pricePeriod: f.pricePeriod,
    pricePerUser: f.pricePerUser ? currencyToNumber(f.pricePerUser) : undefined,
    minUsers: f.minUsers ? Number(f.minUsers) : undefined,
    priceNote: f.priceNote.trim() || undefined,
    badge: f.badge.trim() || undefined,
    highlighted: f.highlighted,
    ctaLabel: f.ctaLabel.trim(),
    ctaType: f.ctaType,
    destinationUrl: f.destinationUrl.trim() || undefined,
    trialDays: f.trialDays ? Number(f.trialDays) : undefined,
    benefits: f.benefits,
    tools: f.tools,
    additionalText: f.additionalText.trim() || undefined,
    active: f.active,
  };
}

/** Link de pré-visualização de cada placement — primeiro item selecionado. */
const PLACEMENT_HREF: Record<SitePackagePlacement, string> = {
  WHATSAPP_AI: "/crm-whatsapp-ia",
  PACKAGES: "/#pacotes",
  HOME: "/",
};

function previewHref(placements: SitePackagePlacement[]): string | null {
  return placements.length ? PLACEMENT_HREF[placements[0]] : null;
}

function StringListEditor({
  label,
  values,
  onChange,
  placeholder,
}: {
  label: string;
  values: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (!v) return;
    onChange([...values, v]);
    setDraft("");
  };
  const move = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= values.length) return;
    const next = [...values];
    [next[idx], next[target]] = [next[target], next[idx]];
    onChange(next);
  };
  return (
    <div>
      <label className={labelCls}>{label}</label>
      <div className="mb-2 flex gap-2">
        <input
          className={inputCls}
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <button
          type="button"
          onClick={add}
          className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-3 text-sm text-navy-100/70 hover:bg-white/10"
        >
          Adicionar
        </button>
      </div>
      {values.length > 0 && (
        <ul className="space-y-1.5">
          {values.map((v, i) => (
            <li
              key={`${v}-${i}`}
              className="flex items-center gap-2 rounded-lg border border-white/5 bg-navy-950/40 px-3 py-1.5 text-sm text-navy-100/80"
            >
              <span className="flex-1">{v}</span>
              <button
                type="button"
                onClick={() => move(i, -1)}
                disabled={i === 0}
                className="text-navy-100/40 hover:text-navy-100 disabled:opacity-20"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={i === values.length - 1}
                className="text-navy-100/40 hover:text-navy-100 disabled:opacity-20"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onChange(values.filter((_, j) => j !== i))}
                className="text-red-400/70 hover:text-red-400"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Aba "Combos Site" — gerencia os pacotes exibidos publicamente no site
 * (LP WhatsApp IA, Pacotes Digitais...). O Combo comercial continua sendo a
 * entidade de produto; aqui só se decide COMO/SE ele aparece no site (ver
 * comentário no model SitePackage em schema.prisma).
 */
export function SitePackagesTab({
  onStatsChange,
}: {
  /** Reporta os números pro cabeçalho da aba Comercial (ver Comercial.tsx). */
  onStatsChange?: (stats: ComercialTabStat[]) => void;
}) {
  const [items, setItems] = useState<SitePackageDTO[]>([]);
  const [combos, setCombos] = useState<ComboOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<SitePackageDTO | "new" | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pkgsRes, combosRes] = await Promise.all([
        fetch("/api/painel/site-packages"),
        fetch("/api/painel/combos"),
      ]);
      const pkgsJson = await pkgsRes.json().catch(() => ({}));
      const combosJson = await combosRes.json().catch(() => ({}));
      setItems(pkgsJson.sitePackages ?? []);
      setCombos(
        (combosJson.combos ?? []).map(
          (c: { id: string; name: string; idealPrice: number | null }) => ({
            id: c.id,
            name: c.name,
            idealPrice: c.idealPrice,
          }),
        ),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (loading) return;
    const active = items.filter((p) => p.active).length;
    onStatsChange?.([
      { label: "Pacotes", value: String(items.length) },
      { label: "Ativos", value: String(active) },
      { label: "Inativos", value: String(items.length - active) },
    ]);
  }, [items, loading, onStatsChange]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  function openNew() {
    setForm(EMPTY);
    setError(null);
    setEditing("new");
  }

  function openEdit(p: SitePackageDTO) {
    setForm(dtoToForm(p));
    setError(null);
    setEditing(p);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const isNew = editing === "new";
      const url = isNew
        ? "/api/painel/site-packages"
        : `/api/painel/site-packages/${(editing as SitePackageDTO).id}`;
      const res = await fetch(url, {
        method: isNew ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formToPayload(form)),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Erro ao salvar pacote");
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar pacote");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(p: SitePackageDTO) {
    await fetch(`/api/painel/site-packages/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !p.active }),
    });
    load();
  }

  async function duplicate(p: SitePackageDTO) {
    await fetch(`/api/painel/site-packages/${p.id}/duplicar`, {
      method: "POST",
    });
    load();
  }

  async function remove(p: SitePackageDTO) {
    if (!window.confirm(`Tem certeza de que deseja excluir "${p.name}"?`)) {
      return;
    }
    const res = await fetch(`/api/painel/site-packages/${p.id}`, {
      method: "DELETE",
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      window.alert(json.error ?? "Erro ao excluir pacote");
      return;
    }
    if (json.mode === "archived") {
      window.alert(
        `"${p.name}" já tem histórico comercial (negócios, clientes ou pagamentos vinculados) — foi arquivado em vez de excluído, pra preservar esse histórico. Ele deixa de aparecer no site.`,
      );
    }
    load();
  }

  async function move(p: SitePackageDTO, dir: -1 | 1) {
    const group = items
      .filter((i) => i.category === p.category)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const idx = group.findIndex((i) => i.id === p.id);
    const swapIdx = idx + dir;
    if (swapIdx < 0 || swapIdx >= group.length) return;
    const reordered = [...group];
    [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
    await fetch("/api/painel/site-packages/reordenar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: reordered.map((i) => i.id) }),
    });
    load();
  }

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando pacotes...</p>;
  }

  if (editing) {
    return (
      <form
        onSubmit={submit}
        className="max-w-3xl space-y-5 rounded-2xl border border-white/10 bg-white/5 p-5"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            {editing === "new"
              ? "Novo pacote"
              : `Editar: ${(editing as SitePackageDTO).name}`}
          </h3>
          <button
            type="button"
            onClick={() => setEditing(null)}
            className="text-navy-100/40 hover:text-navy-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls}>Categoria</label>
            <select
              className={selectCls}
              value={form.category}
              onChange={(e) =>
                set("category", e.target.value as SitePackageCategory)
              }
            >
              {SITE_PACKAGE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {SITE_PACKAGE_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Nome</label>
            <input
              className={inputCls}
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              required
            />
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-navy-950/30 p-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-navy-100/50">
            Exibir em
          </p>
          <div className="flex flex-wrap gap-4">
            {SITE_PACKAGE_PLACEMENTS.map((placement) => (
              <label
                key={placement}
                className="flex items-center gap-2 text-sm text-navy-100/70"
              >
                <input
                  type="checkbox"
                  checked={form.placements.includes(placement)}
                  onChange={(e) =>
                    set(
                      "placements",
                      e.target.checked
                        ? [...form.placements, placement]
                        : form.placements.filter((p) => p !== placement),
                    )
                  }
                  className="h-4 w-4 rounded border-white/20 bg-navy-950"
                />
                {SITE_PACKAGE_PLACEMENT_LABELS[placement]}
              </label>
            ))}
          </div>
          {form.placements.length === 0 && (
            <p className="mt-2 text-[11px] text-amber-400/80">
              Sem página marcada, o pacote não aparece em nenhum lugar do site.
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls}>Descrição curta</label>
            <input
              className={inputCls}
              value={form.shortDescription}
              onChange={(e) => set("shortDescription", e.target.value)}
              maxLength={200}
            />
          </div>
          <div>
            <label className={labelCls}>Badge</label>
            <input
              className={inputCls}
              value={form.badge}
              placeholder="Mais completo"
              onChange={(e) => set("badge", e.target.value)}
            />
          </div>
        </div>

        <div>
          <label className={labelCls}>Descrição comercial</label>
          <textarea
            className={`${inputCls} resize-y`}
            rows={3}
            value={form.commercialDescription}
            onChange={(e) => set("commercialDescription", e.target.value)}
          />
        </div>

        {/* Preço */}
        <div className="rounded-xl border border-white/10 bg-navy-950/30 p-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-navy-100/50">
            Preço
          </p>
          <div className="mb-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Combo vinculado (opcional)</label>
              <select
                className={selectCls}
                value={form.comboId}
                onChange={(e) => set("comboId", e.target.value)}
              >
                <option value="">— Nenhum —</option>
                {combos.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.idealPrice != null
                      ? ` (${formatCurrencyValue(c.idealPrice)})`
                      : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm text-navy-100/70">
                <input
                  type="checkbox"
                  checked={form.useComboPrice}
                  disabled={!form.comboId}
                  onChange={(e) => set("useComboPrice", e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 bg-navy-950"
                />
                Usar preço do Combo (idealPrice) automaticamente
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className={labelCls}>
                {form.useComboPrice
                  ? "Preço (vem do Combo)"
                  : "Preço personalizado"}
              </label>
              <CurrencyInput
                value={form.priceOverride}
                onChange={(v) => set("priceOverride", v)}
                className={form.useComboPrice ? "opacity-50" : undefined}
              />
            </div>
            <div>
              <label className={labelCls}>Periodicidade</label>
              <select
                className={selectCls}
                value={form.pricePeriod}
                onChange={(e) =>
                  set("pricePeriod", e.target.value as SitePackageBillingPeriod)
                }
              >
                {SITE_PACKAGE_BILLING_PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {SITE_PACKAGE_BILLING_PERIOD_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Preço por usuário</label>
              <CurrencyInput
                value={form.pricePerUser}
                onChange={(v) => set("pricePerUser", v)}
              />
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className={labelCls}>Mínimo de usuários</label>
              <input
                type="number"
                min={1}
                className={inputCls}
                value={form.minUsers}
                onChange={(e) => set("minUsers", e.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls}>Texto complementar do preço</label>
              <input
                className={inputCls}
                placeholder="a partir de, 1 usuário"
                value={form.priceNote}
                onChange={(e) => set("priceNote", e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* CTA */}
        <div className="rounded-xl border border-white/10 bg-navy-950/30 p-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-navy-100/50">
            Chamada para ação
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className={labelCls}>Texto do botão</label>
              <input
                className={inputCls}
                value={form.ctaLabel}
                onChange={(e) => set("ctaLabel", e.target.value)}
                required
              />
            </div>
            <div>
              <label className={labelCls}>Tipo</label>
              <select
                className={selectCls}
                value={form.ctaType}
                onChange={(e) =>
                  set("ctaType", e.target.value as SitePackageCtaType)
                }
              >
                {SITE_PACKAGE_CTA_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {SITE_PACKAGE_CTA_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
            {form.ctaType === "TRIAL" && (
              <div>
                <label className={labelCls}>Dias de teste</label>
                <input
                  type="number"
                  min={1}
                  className={inputCls}
                  value={form.trialDays}
                  onChange={(e) => set("trialDays", e.target.value)}
                />
              </div>
            )}
            {form.ctaType === "CUSTOM_URL" && (
              <div>
                <label className={labelCls}>URL de destino</label>
                <input
                  className={inputCls}
                  value={form.destinationUrl}
                  onChange={(e) => set("destinationUrl", e.target.value)}
                />
              </div>
            )}
          </div>
        </div>

        <StringListEditor
          label="Benefícios"
          values={form.benefits}
          onChange={(v) => set("benefits", v)}
          placeholder="Ex.: WhatsApp integrado"
        />
        <StringListEditor
          label="Ferramentas incluídas"
          values={form.tools}
          onChange={(v) => set("tools", v)}
          placeholder="Ex.: Agente de IA"
        />

        <div>
          <label className={labelCls}>Texto adicional</label>
          <input
            className={inputCls}
            value={form.additionalText}
            onChange={(e) => set("additionalText", e.target.value)}
          />
        </div>

        <div className="flex items-center gap-6">
          <label className="flex items-center gap-2 text-sm text-navy-100/70">
            <input
              type="checkbox"
              checked={form.highlighted}
              onChange={(e) => set("highlighted", e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-navy-950"
            />
            Destaque (plano recomendado)
          </label>
          <label className="flex items-center gap-2 text-sm text-navy-100/70">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => set("active", e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-navy-950"
            />
            Ativo (visível no site)
          </label>
        </div>

        {error && <p className="text-xs text-red-400">{error}</p>}

        <div className="flex items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {saving ? "Salvando..." : "Salvar pacote"}
          </button>
          <button
            type="button"
            onClick={() => setEditing(null)}
            className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/60 hover:bg-white/5"
          >
            Cancelar
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <p className="text-xs text-navy-100/50">
          Pacotes exibidos publicamente no site (LP WhatsApp IA, Pacotes
          Digitais...). Alterar aqui reflete no site sem precisar de deploy.
        </p>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
        >
          <Plus className="h-4 w-4" />
          Novo pacote
        </button>
      </div>

      {SITE_PACKAGE_CATEGORIES.map((category) => {
        const group = items
          .filter((i) => i.category === category)
          .sort((a, b) => a.sortOrder - b.sortOrder);
        return (
          <div key={category}>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-navy-100/40">
              {SITE_PACKAGE_CATEGORY_LABELS[category]}
            </h4>
            {group.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/10 p-4 text-xs text-navy-100/40">
                Nenhum pacote cadastrado nesta categoria.
              </p>
            ) : (
              <div className="space-y-2">
                {group.map((p, idx) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-3"
                  >
                    <div className="min-w-[160px] flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-white">{p.name}</span>
                        {p.highlighted && (
                          <span className="rounded-full bg-orange-500/20 px-2 py-0.5 text-[10px] text-orange-300">
                            Destaque
                          </span>
                        )}
                        {!p.active && (
                          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-navy-100/50">
                            Inativo
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-navy-100/50">
                        {p.resolvedPrice != null
                          ? `${formatCurrencyValue(p.resolvedPrice)} · ${SITE_PACKAGE_BILLING_PERIOD_LABELS[p.pricePeriod]}`
                          : "Sob consulta"}
                        {" · "}
                        {SITE_PACKAGE_CTA_TYPE_LABELS[p.ctaType]}
                        {p.comboName ? ` · Combo: ${p.comboName}` : ""}
                        {" · "}
                        {p.placements.length > 0
                          ? p.placements
                              .map((pl) => SITE_PACKAGE_PLACEMENT_LABELS[pl])
                              .join(", ")
                          : "Não exibido no site"}
                      </p>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title="Mover para cima"
                        onClick={() => move(p, -1)}
                        disabled={idx === 0}
                        className="rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10 disabled:opacity-20"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="Mover para baixo"
                        onClick={() => move(p, 1)}
                        disabled={idx === group.length - 1}
                        className="rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10 disabled:opacity-20"
                      >
                        <ArrowDown className="h-4 w-4" />
                      </button>
                      {previewHref(p.placements) && (
                        <a
                          href={previewHref(p.placements)!}
                          target="_blank"
                          rel="noreferrer"
                          title="Visualizar no site"
                          className="rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10"
                        >
                          <ExternalLink className="h-4 w-4" />
                        </a>
                      )}
                      <button
                        type="button"
                        title={p.active ? "Desativar" : "Ativar"}
                        onClick={() => toggleActive(p)}
                        className="rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10"
                      >
                        {p.active ? (
                          <Eye className="h-4 w-4" />
                        ) : (
                          <EyeOff className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        title="Duplicar"
                        onClick={() => duplicate(p)}
                        className="rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10"
                      >
                        <Copy className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="Editar"
                        onClick={() => openEdit(p)}
                        className="rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="Excluir"
                        onClick={() => remove(p)}
                        className="rounded-lg p-1.5 text-red-400/70 hover:bg-red-500/10 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
