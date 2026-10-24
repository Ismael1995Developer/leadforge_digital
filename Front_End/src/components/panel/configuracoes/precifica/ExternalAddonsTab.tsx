"use client";

import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Power } from "lucide-react";
import { calculateExternalAddonPricing } from "@backend/lib/external-addons/pricing";
import type {
  ExternalAddonCapacityUnit,
  ExternalAddonCostBillingMode,
  ExternalAddonDTO,
  ExternalAddonSaleBillingPeriod,
} from "@backend/lib/external-addons/types";
import { BoltenActionsPanel } from "./BoltenActionsPanel";
import { BoltenAccrualPanel } from "./BoltenAccrualPanel";
import { BoltenMarginPanel } from "./BoltenMarginPanel";
import { BoltenCostForecastPanel } from "./BoltenCostForecastPanel";
import { ExternalAddonCapacityPanel } from "./ExternalAddonCapacityPanel";

interface FormState {
  internalName: string;
  commercialName: string;
  slug: string;
  description: string;
  provider: string;
  featureKey: string;
  costAmount: string;
  costCurrency: string;
  exchangeRateToBRL: string;
  costBillingMode: ExternalAddonCostBillingMode;
  targetMarginPercent: string;
  manualSalePrice: string;
  saleBillingPeriod: ExternalAddonSaleBillingPeriod;
  planName: string;
  capacityUnits: string;
  capacityUnit: ExternalAddonCapacityUnit;
}

const EMPTY: FormState = {
  internalName: "",
  commercialName: "",
  slug: "",
  description: "",
  provider: "",
  featureKey: "",
  costAmount: "0",
  costCurrency: "BRL",
  exchangeRateToBRL: "1",
  costBillingMode: "PER_CLIENT_MONTHLY",
  targetMarginPercent: "30",
  manualSalePrice: "",
  saleBillingPeriod: "MONTHLY",
  planName: "",
  capacityUnits: "",
  capacityUnit: "CHANNEL",
};

const inputClass =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none";
const labelClass = "mb-1 block text-xs font-medium text-navy-100/60";
const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const COST_MODE_LABELS: Record<ExternalAddonCostBillingMode, string> = {
  MONTHLY_FIXED: "Fixo mensal",
  PER_CLIENT_MONTHLY: "Por cliente/mês",
  PER_UNIT_MONTHLY: "Por unidade/mês",
  ONE_TIME: "Pagamento único",
  MONTHLY_FIXED_WITH_CAPACITY: "Assinatura da agência com capacidade",
};

const CAPACITY_UNIT_OPTIONS: {
  value: ExternalAddonCapacityUnit;
  label: string;
}[] = [
  { value: "CHANNEL", label: "canais" },
  { value: "CLIENT", label: "clientes" },
  { value: "SEAT", label: "usuários" },
];

function toForm(addon: ExternalAddonDTO): FormState {
  return {
    internalName: addon.internalName,
    commercialName: addon.commercialName,
    slug: addon.slug,
    description: addon.description ?? "",
    provider: addon.provider,
    featureKey: addon.featureKey,
    costAmount: String(addon.costAmount),
    costCurrency: addon.costCurrency,
    exchangeRateToBRL: String(addon.exchangeRateToBRL),
    costBillingMode: addon.costBillingMode,
    targetMarginPercent: String(addon.targetMarginPercent),
    manualSalePrice:
      addon.manualSalePrice == null ? "" : String(addon.manualSalePrice),
    saleBillingPeriod: addon.saleBillingPeriod,
    planName: addon.planName ?? "",
    capacityUnits:
      addon.capacityUnits == null ? "" : String(addon.capacityUnits),
    capacityUnit: addon.capacityUnit ?? "CHANNEL",
  };
}

export function ExternalAddonsTab() {
  const [addons, setAddons] = useState<ExternalAddonDTO[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    const response = await fetch("/api/painel/precifica/external-addons");
    const json = await response.json();
    if (!response.ok) throw new Error(json.error ?? "Falha ao carregar.");
    setAddons(json.addons ?? []);
    setLoading(false);
  };

  useEffect(() => {
    load().catch((cause) => {
      setError(cause instanceof Error ? cause.message : "Falha ao carregar.");
      setLoading(false);
    });
  }, []);

  const preview = useMemo(() => {
    try {
      return calculateExternalAddonPricing({
        costAmount: Number(form.costAmount) || 0,
        exchangeRateToBRL: Number(form.exchangeRateToBRL) || 0,
        targetMarginPercent: Number(form.targetMarginPercent) || 0,
        manualSalePrice:
          form.manualSalePrice === "" ? null : Number(form.manualSalePrice),
        costBillingMode: form.costBillingMode,
        capacityUnits:
          form.capacityUnits === "" ? null : Number(form.capacityUnits),
      });
    } catch {
      return null;
    }
  }, [form]);

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY);
    setError(null);
    setShowForm(true);
  };

  const openEdit = (addon: ExternalAddonDTO) => {
    setEditingId(addon.id);
    setForm(toForm(addon));
    setError(null);
    setShowForm(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(
        editingId
          ? `/api/painel/precifica/external-addons/${editingId}`
          : "/api/painel/precifica/external-addons",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...form,
            description: form.description || null,
            costAmount: Number(form.costAmount),
            exchangeRateToBRL:
              form.costCurrency === "BRL" ? 1 : Number(form.exchangeRateToBRL),
            targetMarginPercent: Number(form.targetMarginPercent),
            manualSalePrice:
              form.manualSalePrice === "" ? null : Number(form.manualSalePrice),
            // Capacidade só existe no modelo de assinatura compartilhada;
            // nos demais vai null pra não deixar teto órfão no cadastro.
            planName:
              form.costBillingMode === "MONTHLY_FIXED_WITH_CAPACITY"
                ? form.planName || null
                : null,
            capacityUnits:
              form.costBillingMode === "MONTHLY_FIXED_WITH_CAPACITY" &&
              form.capacityUnits !== ""
                ? Number(form.capacityUnits)
                : null,
            capacityUnit:
              form.costBillingMode === "MONTHLY_FIXED_WITH_CAPACITY"
                ? form.capacityUnit
                : null,
          }),
        },
      );
      const json = await response.json();
      if (!response.ok) throw new Error(json.error ?? "Falha ao salvar.");
      await load();
      setShowForm(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao salvar.");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (addon: ExternalAddonDTO) => {
    setError(null);
    try {
      const response = await fetch(
        `/api/painel/precifica/external-addons/${addon.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ active: !addon.active }),
        },
      );
      const json = await response.json();
      if (!response.ok) throw new Error(json.error ?? "Falha ao atualizar.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao atualizar.");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-white">Custos externos</h3>
          <p className="text-xs text-navy-100/45">
            Catálogo comercial de APIs e SaaS. Credenciais continuam nas
            integrações do cliente.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-400"
        >
          <Plus className="h-4 w-4" /> Novo recurso
        </button>
      </div>

      {error && (
        <p className="rounded-lg border border-red-400/20 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </p>
      )}

      <ExternalAddonCapacityPanel />

      <BoltenCostForecastPanel />

      <BoltenAccrualPanel />

      <BoltenMarginPanel />

      <BoltenActionsPanel />

      {showForm && (
        <form
          onSubmit={submit}
          className="space-y-4 rounded-xl border border-orange-400/20 bg-navy-950/35 p-4"
        >
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            <label>
              <span className={labelClass}>Nome interno</span>
              <input
                required
                className={inputClass}
                value={form.internalName}
                onChange={(e) => setField("internalName", e.target.value)}
              />
            </label>
            <label>
              <span className={labelClass}>Nome comercial</span>
              <input
                required
                className={inputClass}
                value={form.commercialName}
                onChange={(e) => setField("commercialName", e.target.value)}
              />
            </label>
            <label>
              <span className={labelClass}>Fornecedor</span>
              <input
                required
                className={inputClass}
                value={form.provider}
                onChange={(e) => setField("provider", e.target.value)}
              />
            </label>
            <label>
              <span className={labelClass}>Slug</span>
              <input
                required
                className={inputClass}
                placeholder="postiz-social-publishing"
                value={form.slug}
                onChange={(e) => setField("slug", e.target.value)}
              />
            </label>
            <label>
              <span className={labelClass}>Capability</span>
              <input
                required
                className={inputClass}
                placeholder="social.publishing"
                value={form.featureKey}
                onChange={(e) => setField("featureKey", e.target.value)}
              />
            </label>
            <label>
              <span className={labelClass}>Modelo do custo</span>
              <select
                className={inputClass}
                value={form.costBillingMode}
                onChange={(e) =>
                  setField(
                    "costBillingMode",
                    e.target.value as ExternalAddonCostBillingMode,
                  )
                }
              >
                {Object.entries(COST_MODE_LABELS).map(([value, label]) => (
                  <option key={value} value={value} className="bg-navy-950">
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {form.costBillingMode === "MONTHLY_FIXED_WITH_CAPACITY" && (
              <>
                <label>
                  <span className={labelClass}>Plano no fornecedor</span>
                  <input
                    className={inputClass}
                    placeholder="Pro"
                    value={form.planName}
                    onChange={(e) => setField("planName", e.target.value)}
                  />
                </label>
                <label>
                  <span className={labelClass}>Capacidade total</span>
                  <input
                    required
                    type="number"
                    min="1"
                    step="1"
                    className={inputClass}
                    placeholder="30"
                    value={form.capacityUnits}
                    onChange={(e) => setField("capacityUnits", e.target.value)}
                  />
                </label>
                <label>
                  <span className={labelClass}>Unidade da capacidade</span>
                  <select
                    className={inputClass}
                    value={form.capacityUnit}
                    onChange={(e) =>
                      setField(
                        "capacityUnit",
                        e.target.value as ExternalAddonCapacityUnit,
                      )
                    }
                  >
                    {CAPACITY_UNIT_OPTIONS.map((option) => (
                      <option
                        key={option.value}
                        value={option.value}
                        className="bg-navy-950"
                      >
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label>
              <span className={labelClass}>Custo do fornecedor</span>
              <input
                required
                type="number"
                min="0"
                step="0.01"
                className={inputClass}
                value={form.costAmount}
                onChange={(e) => setField("costAmount", e.target.value)}
              />
            </label>
            <label>
              <span className={labelClass}>Moeda</span>
              <input
                required
                maxLength={3}
                className={inputClass}
                value={form.costCurrency}
                onChange={(e) => {
                  const currency = e.target.value.toUpperCase();
                  setForm((current) => ({
                    ...current,
                    costCurrency: currency,
                    exchangeRateToBRL:
                      currency === "BRL" ? "1" : current.exchangeRateToBRL,
                  }));
                }}
              />
            </label>
            <label>
              <span className={labelClass}>Câmbio para BRL</span>
              <input
                required
                type="number"
                min="0.000001"
                step="0.000001"
                disabled={form.costCurrency === "BRL"}
                className={inputClass}
                value={form.exchangeRateToBRL}
                onChange={(e) => setField("exchangeRateToBRL", e.target.value)}
              />
            </label>
            <label>
              <span className={labelClass}>Margem alvo (%)</span>
              <input
                required
                type="number"
                min="0"
                max="99.99"
                step="0.01"
                className={inputClass}
                value={form.targetMarginPercent}
                onChange={(e) =>
                  setField("targetMarginPercent", e.target.value)
                }
              />
            </label>
            <label>
              <span className={labelClass}>Preço comercial (opcional)</span>
              <input
                type="number"
                min="0"
                step="0.01"
                className={inputClass}
                value={form.manualSalePrice}
                onChange={(e) => setField("manualSalePrice", e.target.value)}
              />
            </label>
            <label>
              <span className={labelClass}>Periodicidade da venda</span>
              <select
                className={inputClass}
                value={form.saleBillingPeriod}
                onChange={(e) =>
                  setField(
                    "saleBillingPeriod",
                    e.target.value as ExternalAddonSaleBillingPeriod,
                  )
                }
              >
                <option value="MONTHLY" className="bg-navy-950">
                  Mensal
                </option>
                <option value="YEARLY" className="bg-navy-950">
                  Anual
                </option>
                <option value="ONE_TIME" className="bg-navy-950">
                  Única
                </option>
              </select>
            </label>
          </div>
          <label>
            <span className={labelClass}>Descrição comercial</span>
            <textarea
              rows={2}
              className={inputClass}
              value={form.description}
              onChange={(e) => setField("description", e.target.value)}
            />
          </label>

          {preview && (
            <div className="grid gap-2 rounded-lg bg-white/5 p-3 text-xs text-navy-100/70 sm:grid-cols-4">
              <span>Custo BRL: {brl.format(preview.costBRL)}</span>
              {form.costBillingMode === "MONTHLY_FIXED_WITH_CAPACITY" && (
                <span>
                  Custo por unidade: {brl.format(preview.unitCostBRL)}
                </span>
              )}
              <span>Sugerido: {brl.format(preview.suggestedPrice)}</span>
              <span>Lucro bruto: {brl.format(preview.grossProfit)}</span>
              <span>Margem efetiva: {preview.effectiveMarginPercent}%</span>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-white/10 px-3 py-2 text-sm text-navy-100/70"
            >
              Cancelar
            </button>
            <button
              disabled={saving}
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {saving ? "Salvando..." : "Salvar"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando...</p>
      ) : addons.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-navy-100/40">
          Nenhum recurso externo cadastrado.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="min-w-[1050px] w-full text-left text-xs">
            <thead className="bg-white/5 text-navy-100/50">
              <tr>
                <th className="px-3 py-3">Fornecedor / recurso</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">Custo</th>
                <th className="px-3 py-3">Câmbio</th>
                <th className="px-3 py-3">Custo BRL</th>
                <th className="px-3 py-3">Margem</th>
                <th className="px-3 py-3">Sugerido / comercial</th>
                <th className="px-3 py-3">Vínculos</th>
                <th className="px-3 py-3">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {addons.map((addon) => (
                <tr key={addon.id} className="text-navy-100/70">
                  <td className="px-3 py-3">
                    <strong className="block text-white">
                      {addon.commercialName}
                    </strong>
                    <span>
                      {addon.provider} · {addon.featureKey}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    {addon.active ? "Ativo" : "Inativo"}
                  </td>
                  <td className="px-3 py-3">
                    {addon.costCurrency} {addon.costAmount.toFixed(2)}
                    <span className="block text-navy-100/40">
                      {COST_MODE_LABELS[addon.costBillingMode]}
                    </span>
                  </td>
                  <td className="px-3 py-3">{addon.exchangeRateToBRL}</td>
                  <td className="px-3 py-3">{brl.format(addon.costBRL)}</td>
                  <td className="px-3 py-3">
                    {addon.targetMarginPercent}%
                    <span className="block text-navy-100/40">
                      efetiva {addon.effectiveMarginPercent}%
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    {brl.format(addon.suggestedPrice)}
                    <strong className="block text-white">
                      {brl.format(addon.salePrice)}
                    </strong>
                  </td>
                  <td className="px-3 py-3">
                    {addon.serviceCount} serviços · {addon.comboCount} combos
                    <span className="block text-navy-100/40">
                      {addon.activeClientCount} clientes ativos
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex gap-1">
                      <button
                        type="button"
                        title="Editar"
                        onClick={() => openEdit(addon)}
                        className="rounded-md p-2 hover:bg-white/10"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title={addon.active ? "Desativar" : "Ativar"}
                        onClick={() => toggle(addon)}
                        className="rounded-md p-2 hover:bg-white/10"
                      >
                        <Power className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
