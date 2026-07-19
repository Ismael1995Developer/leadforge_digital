"use client";

import { useEffect, useState, useCallback } from "react";
import { Plus, Trash2, Pencil, Loader2 } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import type { TechnicalAreaDTO } from "@/lib/precifica/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function AreasTecnicasTab() {
  const [areas, setAreas] = useState<TechnicalAreaDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<TechnicalAreaDTO | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/painel/precifica/areas-tecnicas");
    if (r.ok) setAreas((await r.json()).areas ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (id: string) => {
    if (!confirm("Excluir esta área técnica?")) return;
    await fetch(`/api/painel/precifica/areas-tecnicas/${id}`, {
      method: "DELETE",
    });
    setEditing(null);
    load();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-white">Áreas técnicas</p>
          <p className="text-[11px] text-navy-100/40">
            O fator multiplica o custo-base por hora: custo da hora técnica =
            base × fator.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-2 text-xs font-semibold text-white shadow transition-transform hover:scale-[1.03]"
        >
          <Plus className="h-3.5 w-3.5" />
          Nova área
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando áreas…</p>
      ) : areas.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-navy-100/40">
          Nenhuma área técnica. Ex.: Design (1,00), Tráfego (1,10),
          Desenvolvimento (1,30), Segurança (1,50).
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-navy-100/50">
              <tr>
                <th className="px-3 py-2.5">Área</th>
                <th className="px-3 py-2.5 text-right">Fator técnico</th>
                <th className="px-3 py-2.5 text-right">Custo hora técnica</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {areas.map((a) => (
                <tr
                  key={a.id}
                  className={`hover:bg-white/5 ${a.active ? "" : "opacity-50"}`}
                >
                  <td className="px-3 py-2.5 font-medium text-white">
                    {a.name}
                    {!a.active && (
                      <span className="ml-2 text-[10px] text-navy-100/40">
                        inativa
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/70">
                    {a.technicalFactor.toLocaleString("pt-BR", {
                      minimumFractionDigits: 2,
                    })}
                  </td>
                  <td className="px-3 py-2.5 text-right font-medium text-orange-300">
                    {a.hourlyCost != null ? brl.format(a.hourlyCost) : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => setEditing(a)}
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
        <AreaModal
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

function AreaModal({
  initial,
  onClose,
  onSaved,
  onDelete,
}: {
  initial: TechnicalAreaDTO | null;
  onClose: () => void;
  onSaved: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [factor, setFactor] = useState(
    initial ? String(initial.technicalFactor) : "1.00",
  );
  const [active, setActive] = useState(initial?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const url = initial
        ? `/api/painel/precifica/areas-tecnicas/${initial.id}`
        : "/api/painel/precifica/areas-tecnicas";
      const res = await fetch(url, {
        method: initial ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          technicalFactor: Number(String(factor).replace(",", ".")),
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
      title={initial ? "Editar área técnica" : "Nova área técnica"}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Nome</label>
          <input
            className={inputCls}
            placeholder="Ex.: Desenvolvimento"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <label className={labelCls}>Fator técnico</label>
          <input
            type="number"
            step="0.05"
            min="0.1"
            max="10"
            className={inputCls}
            value={factor}
            onChange={(e) => setFactor(e.target.value)}
          />
          <p className="mt-1 text-[11px] text-navy-100/40">
            1,00 = sem acréscimo. 1,30 = +30% sobre o custo-base por hora.
          </p>
        </div>
        <label className="inline-flex items-center gap-2 text-sm text-navy-100/70">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-navy-950"
          />
          Área ativa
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
