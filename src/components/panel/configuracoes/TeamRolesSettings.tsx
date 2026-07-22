"use client";

import { useEffect, useState } from "react";
import { Loader2, Pencil, Plus, Trash2, X } from "lucide-react";

interface TeamRoleRow {
  id: string;
  name: string;
  currentUserId: string | null;
  currentUserName: string | null;
}

interface TeamOption {
  id: string;
  name: string;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function TeamRolesSettings() {
  const [roles, setRoles] = useState<TeamRoleRow[]>([]);
  const [team, setTeam] = useState<TeamOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [currentUserId, setCurrentUserId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchRoles = () => {
    setLoading(true);
    fetch("/api/painel/papeis")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.roles && setRoles(j.roles))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchRoles();
    fetch("/api/painel/equipe")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.team && setTeam(j.team))
      .catch(() => {});
  }, []);

  const startCreate = () => {
    setCreating(true);
    setEditingId(null);
    setName("");
    setCurrentUserId("");
    setError(null);
  };

  const startEdit = (r: TeamRoleRow) => {
    setEditingId(r.id);
    setCreating(false);
    setName(r.name);
    setCurrentUserId(r.currentUserId ?? "");
    setError(null);
  };

  const cancel = () => {
    setCreating(false);
    setEditingId(null);
    setError(null);
  };

  const save = async () => {
    if (!name.trim()) {
      setError("Informe o nome da função");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const url = editingId
        ? `/api/painel/papeis/${editingId}`
        : "/api/painel/papeis";
      const res = await fetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), currentUserId }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || "Erro ao salvar");
      }
      cancel();
      fetchRoles();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (
      !window.confirm(
        "Excluir esta função? Tarefas já geradas não são afetadas.",
      )
    ) {
      return;
    }
    await fetch(`/api/painel/papeis/${id}`, { method: "DELETE" });
    fetchRoles();
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-navy-100/40">
        <Loader2 className="h-4 w-4 animate-spin" /> Carregando funções...
      </div>
    );
  }

  const isEditing = creating || editingId;

  return (
    <div className="max-w-3xl space-y-4">
      {!isEditing && (
        <>
          {roles.length === 0 && (
            <p className="text-sm text-navy-100/40">
              Nenhuma função cadastrada ainda.
            </p>
          )}
          {roles.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] p-4"
            >
              <div>
                <h3 className="text-sm font-semibold text-white">{r.name}</h3>
                <p className="mt-1 text-xs text-navy-100/40">
                  {r.currentUserName
                    ? `Exercida por ${r.currentUserName}`
                    : "Vaga — sem responsável atual"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => startEdit(r)}
                  title="Editar"
                  className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => remove(r.id)}
                  title="Excluir"
                  className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-red-500/10 hover:text-red-300"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex items-center gap-2 rounded-lg border border-dashed border-white/15 px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:border-orange-400/40 hover:text-orange-300"
          >
            <Plus className="h-4 w-4" /> Nova função
          </button>
        </>
      )}

      {isEditing && (
        <div className="space-y-4 rounded-xl border border-orange-400/20 bg-orange-500/[0.03] p-5">
          <h3 className="text-sm font-semibold text-white">
            {creating ? "Nova função" : "Editar função"}
          </h3>
          <div>
            <label className={labelCls} htmlFor="roleName">
              Nome da função
            </label>
            <input
              id="roleName"
              className={inputCls}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Designer, Gestor de Tráfego"
            />
          </div>

          <div>
            <label className={labelCls} htmlFor="currentUserId">
              Quem exerce a função agora
            </label>
            <select
              id="currentUserId"
              className={inputCls}
              value={currentUserId}
              onChange={(e) => setCurrentUserId(e.target.value)}
            >
              <option value="" className="bg-navy-950">
                Vaga (sem responsável)
              </option>
              {team.map((u) => (
                <option key={u.id} value={u.id} className="bg-navy-950">
                  {u.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-navy-100/40">
              Trocar aqui não exige tocar em nenhuma tarefa já atribuída à
              função — todas passam a apontar pra pessoa nova automaticamente.
            </p>
          </div>

          {error && (
            <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={cancel}
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
            >
              <X className="h-4 w-4" /> Cancelar
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? "Salvando..." : "Salvar função"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
