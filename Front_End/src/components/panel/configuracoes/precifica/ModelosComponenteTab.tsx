"use client";

import { useEffect, useState, useCallback } from "react";
import { Plus, Trash2, Pencil, Loader2, Layers } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { formatCurrencyValue, currencyToNumber } from "@backend/lib/currency";
import {
  COMPONENT_KINDS,
  COMPONENT_KIND_LABELS,
  type ComponentTemplateDTO,
  type ComponentKind,
} from "@backend/lib/precifica/catalogo-types";
import { TECHNICAL_AREAS } from "@backend/lib/precifica/areas-tecnicas";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

function areaName(id: string | null): string {
  if (!id) return "—";
  return TECHNICAL_AREAS.find((a) => a.id === id)?.name ?? id;
}

export function ModelosComponenteTab() {
  const [rows, setRows] = useState<ComponentTemplateDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ComponentTemplateDTO | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/painel/precifica/modelos-componente");
    if (r.ok) setRows((await r.json()).templates ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (id: string) => {
    if (!confirm("Excluir este modelo de componente?")) return;
    await fetch(`/api/painel/precifica/modelos-componente/${id}`, {
      method: "DELETE",
    });
    setEditing(null);
    load();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-white">
            Modelos de componente
          </p>
          <p className="text-[11px] text-navy-100/40">
            Biblioteca reutilizável para montar serviços rápido — aplique um
            modelo no formulário de serviço em vez de digitar tudo de novo.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-2 text-xs font-semibold text-white shadow transition-transform hover:scale-[1.03]"
        >
          <Plus className="h-3.5 w-3.5" />
          Novo modelo
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando…</p>
      ) : rows.length === 0 ? (
        <p className="flex items-center gap-2 rounded-xl border border-white/10 bg-navy-950/30 px-3 py-4 text-sm text-navy-100/40">
          <Layers className="h-4 w-4" />
          Nenhum modelo cadastrado ainda.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[620px] text-left text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-navy-100/50">
              <tr>
                <th className="px-3 py-2.5">Modelo</th>
                <th className="px-3 py-2.5">Tipo</th>
                <th className="px-3 py-2.5 text-right">Horas/Preço</th>
                <th className="px-3 py-2.5 text-right">Qtd. padrão</th>
                <th className="px-3 py-2.5">Área</th>
                <th className="px-3 py-2.5">Consolidável</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.map((c) => (
                <tr
                  key={c.id}
                  className={`hover:bg-white/5 ${c.active ? "" : "opacity-50"}`}
                >
                  <td className="px-3 py-2.5 font-medium text-white">
                    {c.name}
                  </td>
                  <td className="px-3 py-2.5 text-navy-100/60">
                    {COMPONENT_KIND_LABELS[c.kind]}
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/60">
                    {c.kind === "HOURS"
                      ? c.hours != null
                        ? `${c.hours}h`
                        : "—"
                      : c.unitPrice != null
                        ? formatCurrencyValue(c.unitPrice)
                        : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/60">
                    {c.defaultQuantity}
                  </td>
                  <td className="px-3 py-2.5 text-navy-100/60">
                    {areaName(c.technicalAreaId)}
                  </td>
                  <td className="px-3 py-2.5 text-navy-100/60">
                    {c.consolidatable ? "Sim" : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => setEditing(c)}
                      className="rounded-lg p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(creating || editing) && (
        <ComponentTemplateModal
          initial={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={() => {
            setCreating(false);
            setEditing(null);
            load();
          }}
          onDelete={editing ? () => remove(editing.id) : undefined}
        />
      )}
    </div>
  );
}

function ComponentTemplateModal({
  initial,
  onClose,
  onSaved,
  onDelete,
}: {
  initial: ComponentTemplateDTO | null;
  onClose: () => void;
  onSaved: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<ComponentKind>(initial?.kind ?? "UNIT");
  const [hours, setHours] = useState(
    initial?.hours != null ? String(initial.hours) : "",
  );
  const [unitPrice, setUnitPrice] = useState(
    initial?.unitPrice != null ? formatCurrencyValue(initial.unitPrice) : "",
  );
  const [defaultQuantity, setDefaultQuantity] = useState(
    initial ? String(initial.defaultQuantity) : "1",
  );
  const [technicalAreaId, setTechnicalAreaId] = useState(
    initial?.technicalAreaId ?? "",
  );
  const [consolidatable, setConsolidatable] = useState(
    initial?.consolidatable ?? false,
  );
  const [active, setActive] = useState(initial?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const url = initial
        ? `/api/painel/precifica/modelos-componente/${initial.id}`
        : "/api/painel/precifica/modelos-componente";
      const res = await fetch(url, {
        method: initial ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          kind,
          hours: hours ? Number(hours.replace(",", ".")) : undefined,
          unitPrice: unitPrice ? currencyToNumber(unitPrice) : undefined,
          defaultQuantity: defaultQuantity
            ? Number(defaultQuantity)
            : undefined,
          technicalAreaId: technicalAreaId || undefined,
          consolidatable,
          active,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={
        initial ? "Editar modelo de componente" : "Novo modelo de componente"
      }
      onClose={onClose}
    >
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Nome</label>
          <input
            className={inputCls}
            placeholder="Ex.: Reunião de diagnóstico"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Tipo</label>
            <select
              className={inputCls}
              value={kind}
              onChange={(e) => setKind(e.target.value as ComponentKind)}
            >
              {COMPONENT_KINDS.map((k) => (
                <option key={k} value={k} className="bg-navy-950">
                  {COMPONENT_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          {kind === "HOURS" ? (
            <div>
              <label className={labelCls}>Horas</label>
              <input
                type="number"
                step="0.5"
                min="0"
                className={inputCls}
                placeholder="0"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
              />
            </div>
          ) : (
            <div>
              <label className={labelCls}>Preço unitário (R$)</label>
              <CurrencyInput value={unitPrice} onChange={setUnitPrice} />
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Quantidade padrão</label>
            <input
              type="number"
              min="1"
              className={inputCls}
              value={defaultQuantity}
              onChange={(e) => setDefaultQuantity(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>Área técnica</label>
            <select
              className={inputCls}
              value={technicalAreaId}
              onChange={(e) => setTechnicalAreaId(e.target.value)}
            >
              <option value="" className="bg-navy-950">
                Área do serviço (padrão)
              </option>
              {TECHNICAL_AREAS.map((a) => (
                <option key={a.id} value={a.id} className="bg-navy-950">
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 text-sm text-navy-100/70">
          <input
            type="checkbox"
            checked={consolidatable}
            onChange={(e) => setConsolidatable(e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-navy-950"
          />
          Consolidável no combo (não duplicar quando o serviço repetir)
        </label>
        <label className="inline-flex items-center gap-2 text-sm text-navy-100/70">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-navy-950"
          />
          Ativo
        </label>

        {error && <p className="text-xs text-red-400">{error}</p>}

        <div className="flex items-center justify-between pt-1">
          {onDelete ? (
            <button
              type="button"
              onClick={onDelete}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving || !name}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
