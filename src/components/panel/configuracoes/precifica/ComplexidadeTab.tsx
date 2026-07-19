"use client";

import { useEffect, useState, useCallback } from "react";
import { Plus, Trash2, Pencil, Loader2 } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import type { ComplexityProfileDTO } from "@/lib/precifica/catalogo-types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function ComplexidadeTab() {
  const [rows, setRows] = useState<ComplexityProfileDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ComplexityProfileDTO | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/painel/precifica/complexidade");
    if (r.ok) setRows((await r.json()).profiles ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (id: string) => {
    if (!confirm("Excluir este perfil de complexidade?")) return;
    await fetch(`/api/painel/precifica/complexidade/${id}`, {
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
            Perfis de complexidade
          </p>
          <p className="text-[11px] text-navy-100/40">
            O multiplicador ajusta o custo técnico. O questionário de 5
            critérios (nota 1–3) cai na faixa pelo score médio.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-2 text-xs font-semibold text-white shadow transition-transform hover:scale-[1.03]"
        >
          <Plus className="h-3.5 w-3.5" />
          Novo perfil
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando…</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[480px] text-left text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-navy-100/50">
              <tr>
                <th className="px-3 py-2.5">Perfil</th>
                <th className="px-3 py-2.5 text-right">Multiplicador</th>
                <th className="px-3 py-2.5 text-right">Score até</th>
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
                  <td className="px-3 py-2.5 text-right font-medium text-orange-300">
                    {c.multiplier.toLocaleString("pt-BR", {
                      minimumFractionDigits: 2,
                    })}
                    ×
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/60">
                    {c.scoreMax != null
                      ? c.scoreMax.toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                        })
                      : "—"}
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
        <ProfileModal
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

function ProfileModal({
  initial,
  onClose,
  onSaved,
  onDelete,
}: {
  initial: ComplexityProfileDTO | null;
  onClose: () => void;
  onSaved: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [multiplier, setMultiplier] = useState(
    initial ? String(initial.multiplier) : "1.00",
  );
  const [scoreMax, setScoreMax] = useState(
    initial?.scoreMax != null ? String(initial.scoreMax) : "",
  );
  const [active, setActive] = useState(initial?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const url = initial
        ? `/api/painel/precifica/complexidade/${initial.id}`
        : "/api/painel/precifica/complexidade";
      const res = await fetch(url, {
        method: initial ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          multiplier: Number(String(multiplier).replace(",", ".")),
          scoreMax: scoreMax
            ? Number(String(scoreMax).replace(",", "."))
            : null,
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
      title={initial ? "Editar complexidade" : "Novo perfil de complexidade"}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Nome</label>
          <input
            className={inputCls}
            placeholder="Ex.: Intermediária"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Multiplicador</label>
            <input
              type="number"
              step="0.05"
              min="0.1"
              className={inputCls}
              value={multiplier}
              onChange={(e) => setMultiplier(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>Score médio até (1–3)</label>
            <input
              type="number"
              step="0.01"
              min="1"
              max="3"
              className={inputCls}
              placeholder="deixe vazio p/ manual"
              value={scoreMax}
              onChange={(e) => setScoreMax(e.target.value)}
            />
          </div>
        </div>
        <p className="text-[11px] text-navy-100/40">
          Ex.: Simples 1,00 (score até 1,40); Intermediária 1,20 (até 2,20);
          Avançada 1,50 (até 3,00); Personalizada sem faixa.
        </p>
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
