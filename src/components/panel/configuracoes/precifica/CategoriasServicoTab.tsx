"use client";

import { useEffect, useState, useCallback } from "react";
import { Plus, Trash2, Pencil, Loader2 } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import type { ServiceCategoryDTO } from "@/lib/precifica/catalogo-types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

export function CategoriasServicoTab() {
  const [rows, setRows] = useState<ServiceCategoryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ServiceCategoryDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/painel/precifica/categorias-servico");
    if (r.ok) setRows((await r.json()).categories ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const add = async () => {
    if (!newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/precifica/categorias-servico", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim() }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Erro");
      setNewName("");
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Excluir esta categoria?")) return;
    await fetch(`/api/painel/precifica/categorias-servico/${id}`, {
      method: "DELETE",
    });
    load();
  };

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-medium text-white">Categorias de serviço</p>
        <p className="text-[11px] text-navy-100/40">
          Organizam o catálogo (gestão mensal, tráfego, sites, automação…).
        </p>
      </div>

      <div className="flex gap-2">
        <input
          className={inputCls}
          placeholder="Nova categoria de serviço"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <button
          type="button"
          onClick={add}
          disabled={busy}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 text-sm font-semibold text-white disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          Adicionar
        </button>
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando…</p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-navy-100/40">
          Nenhuma categoria de serviço ainda.
        </div>
      ) : (
        <ul className="divide-y divide-white/5 rounded-xl border border-white/10">
          {rows.map((c) => (
            <li
              key={c.id}
              className={`flex items-center justify-between px-3 py-2.5 text-sm ${
                c.active ? "" : "opacity-50"
              }`}
            >
              <span className="font-medium text-white">{c.name}</span>
              <span className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setEditing(c)}
                  className="rounded-lg p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => remove(c.id)}
                  className="rounded-lg p-1.5 text-red-300/70 transition-colors hover:bg-white/5 hover:text-red-300"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <EditModal
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function EditModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: ServiceCategoryDTO;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [active, setActive] = useState(initial.active);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/precifica/categorias-servico/${initial.id}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, active }),
        },
      );
      if (!res.ok) throw new Error((await res.json()).error || "Erro");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Editar categoria" onClose={onClose}>
      <div className="space-y-4">
        <input
          className={inputCls}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <label className="inline-flex items-center gap-2 text-sm text-navy-100/70">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-navy-950"
          />
          Ativa
        </label>
        {error && <p className="text-xs text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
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
    </Modal>
  );
}
