"use client";

import { useEffect, useState, useCallback } from "react";
import { Plus, Trash2, Pencil, Loader2, ShieldAlert } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import {
  SLA_KINDS,
  SLA_KIND_LABELS,
  type SlaProfileDTO,
  type SlaKind,
} from "@backend/lib/precifica/catalogo-types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function SlaTab() {
  const [rows, setRows] = useState<SlaProfileDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<SlaProfileDTO | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/painel/precifica/sla");
    if (r.ok) setRows((await r.json()).profiles ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (id: string) => {
    if (!confirm("Excluir este perfil de SLA?")) return;
    await fetch(`/api/painel/precifica/sla/${id}`, { method: "DELETE" });
    setEditing(null);
    load();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-white">Perfis de SLA</p>
          <p className="text-[11px] text-navy-100/40">
            O adicional incide sobre o preço-base. SLA crítico pode exigir
            aprovação admin.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-2 text-xs font-semibold text-white shadow transition-transform hover:scale-[1.03]"
        >
          <Plus className="h-3.5 w-3.5" />
          Novo SLA
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando…</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-navy-100/50">
              <tr>
                <th className="px-3 py-2.5">SLA</th>
                <th className="px-3 py-2.5">Tipo</th>
                <th className="px-3 py-2.5 text-right">Adicional</th>
                <th className="px-3 py-2.5">Aprovação</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.map((s) => (
                <tr
                  key={s.id}
                  className={`hover:bg-white/5 ${s.active ? "" : "opacity-50"}`}
                >
                  <td className="px-3 py-2.5 font-medium text-white">
                    {s.name}
                  </td>
                  <td className="px-3 py-2.5 text-navy-100/60">
                    {SLA_KIND_LABELS[s.kind]}
                  </td>
                  <td className="px-3 py-2.5 text-right font-medium text-orange-300">
                    +
                    {(s.additionalPct * 100).toLocaleString("pt-BR", {
                      maximumFractionDigits: 2,
                    })}
                    %
                  </td>
                  <td className="px-3 py-2.5 text-navy-100/60">
                    {s.requiresApproval ? (
                      <span className="inline-flex items-center gap-1 text-amber-300">
                        <ShieldAlert className="h-3.5 w-3.5" /> Exige
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => setEditing(s)}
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
        <SlaModal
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

function SlaModal({
  initial,
  onClose,
  onSaved,
  onDelete,
}: {
  initial: SlaProfileDTO | null;
  onClose: () => void;
  onSaved: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<SlaKind>(initial?.kind ?? "DELIVERY");
  const [pct, setPct] = useState(
    initial ? String(Math.round(initial.additionalPct * 10000) / 100) : "0",
  );
  const [requiresApproval, setRequiresApproval] = useState(
    initial?.requiresApproval ?? false,
  );
  const [active, setActive] = useState(initial?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const url = initial
        ? `/api/painel/precifica/sla/${initial.id}`
        : "/api/painel/precifica/sla";
      const res = await fetch(url, {
        method: initial ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          kind,
          additionalPct: (Number(pct) || 0) / 100,
          requiresApproval,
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
      title={initial ? "Editar SLA" : "Novo perfil de SLA"}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Nome</label>
          <input
            className={inputCls}
            placeholder="Ex.: Urgente"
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
              onChange={(e) => setKind(e.target.value as SlaKind)}
            >
              {SLA_KINDS.map((k) => (
                <option key={k} value={k} className="bg-navy-950">
                  {SLA_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Adicional (%)</label>
            <div className="relative">
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                className={`${inputCls} pr-8`}
                value={pct}
                onChange={(e) => setPct(e.target.value)}
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-navy-100/40">
                %
              </span>
            </div>
          </div>
        </div>
        <p className="text-[11px] text-navy-100/40">
          Normal 0%, Prioritário 15%, Urgente 30%, Crítico 50% (editáveis).
        </p>
        <label className="inline-flex items-center gap-2 text-sm text-navy-100/70">
          <input
            type="checkbox"
            checked={requiresApproval}
            onChange={(e) => setRequiresApproval(e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-navy-950"
          />
          Exige aprovação do admin (SLA crítico)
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
