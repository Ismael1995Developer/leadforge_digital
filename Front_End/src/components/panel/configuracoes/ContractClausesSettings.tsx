"use client";

import { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Plus,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { ContractClauseDTO } from "@backend/lib/contratos/clause-types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

interface ServiceOption {
  id: string;
  name: string;
}

export function ContractClausesSettings() {
  const [clauses, setClauses] = useState<ContractClauseDTO[]>([]);
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const fetchClauses = () => {
    setLoading(true);
    fetch("/api/painel/contratos/clausulas")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.clauses && setClauses(j.clauses))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchClauses();
    fetch("/api/painel/servicos")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (j) =>
          j?.services &&
          setServices(
            (j.services as ServiceOption[])
              .map((s) => ({ id: s.id, name: s.name }))
              .sort((a, b) => a.name.localeCompare(b.name)),
          ),
      )
      .catch(() => {});
  }, []);

  const startCreate = () => {
    setCreating(true);
    setEditingId(null);
    setTitle("");
    setContent("");
    setSelectedServiceIds([]);
    setError(null);
  };

  const startEdit = (c: ContractClauseDTO) => {
    setEditingId(c.id);
    setCreating(false);
    setTitle(c.title);
    setContent(c.content);
    setSelectedServiceIds(c.serviceIds);
    setError(null);
  };

  const cancel = () => {
    setCreating(false);
    setEditingId(null);
    setError(null);
  };

  const toggleService = (id: string) => {
    setSelectedServiceIds((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id],
    );
  };

  const save = async () => {
    if (!title.trim()) {
      setError("Informe o título da cláusula");
      return;
    }
    if (!content.trim()) {
      setError("O conteúdo da cláusula não pode estar vazio");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const url = editingId
        ? `/api/painel/contratos/clausulas/${editingId}`
        : "/api/painel/contratos/clausulas";
      const res = await fetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          content,
          serviceIds: selectedServiceIds,
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || "Erro ao salvar");
      }
      cancel();
      fetchClauses();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (
      !window.confirm(
        "Excluir esta cláusula? Contratos já gerados não são afetados.",
      )
    ) {
      return;
    }
    await fetch(`/api/painel/contratos/clausulas/${id}`, { method: "DELETE" });
    fetchClauses();
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-navy-100/40">
        <Loader2 className="h-4 w-4 animate-spin" /> Carregando cláusulas...
      </div>
    );
  }

  const isEditing = creating || editingId;

  return (
    <div className="max-w-3xl space-y-4">
      {!isEditing && (
        <>
          {clauses.length === 0 && (
            <p className="text-sm text-navy-100/40">
              Nenhuma cláusula cadastrada ainda.
            </p>
          )}
          {clauses.map((c) => (
            <div
              key={c.id}
              className="rounded-xl border border-white/10 bg-white/[0.02] p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate text-sm font-semibold text-white">
                      {c.title}
                    </h3>
                    <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/15 px-2 py-0.5 text-[10px] font-semibold text-orange-300">
                      <Tag className="h-2.5 w-2.5" />
                      {c.serviceIds.length}{" "}
                      {c.serviceIds.length === 1 ? "serviço" : "serviços"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-navy-100/40">
                    {c.content.length} caracteres
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedId(expandedId === c.id ? null : c.id)
                    }
                    title="Visualizar"
                    className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    {expandedId === c.id ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => startEdit(c)}
                    title="Editar"
                    className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(c.id)}
                    title="Excluir"
                    className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-red-500/10 hover:text-red-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {expandedId === c.id && (
                <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-white/5 bg-navy-950/40 p-3 font-mono text-[11px] leading-5 text-navy-100/60">
                  {c.content}
                </pre>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex items-center gap-2 rounded-lg border border-dashed border-white/15 px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:border-orange-400/40 hover:text-orange-300"
          >
            <Plus className="h-4 w-4" /> Nova cláusula
          </button>
        </>
      )}

      {isEditing && (
        <div className="space-y-4 rounded-xl border border-orange-400/20 bg-orange-500/[0.03] p-5">
          <h3 className="text-sm font-semibold text-white">
            {creating ? "Nova cláusula" : "Editar cláusula"}
          </h3>
          <div>
            <label className="mb-1 block text-xs font-medium text-navy-100/60">
              Título
            </label>
            <input
              className={inputCls}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex: SLA de suporte técnico"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-navy-100/60">
              Conteúdo
            </label>
            <textarea
              rows={8}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className={`${inputCls} resize-y leading-6`}
              placeholder="Texto da cláusula..."
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-navy-100/60">
              Aplicar aos serviços
            </label>
            <p className="mb-2 text-[11px] text-navy-100/40">
              Quando um destes serviços estiver na proposta aceita, esta
              cláusula entra automaticamente no contrato gerado.
            </p>
            {services.length === 0 ? (
              <p className="text-xs text-navy-100/40">
                Nenhum serviço cadastrado no catálogo.
              </p>
            ) : (
              <div className="max-h-48 space-y-1 overflow-auto rounded-lg border border-white/10 bg-navy-950/40 p-2">
                {services.map((s) => (
                  <label
                    key={s.id}
                    className="flex items-center gap-2 rounded px-2 py-1.5 text-sm text-navy-100/70 hover:bg-white/5"
                  >
                    <input
                      type="checkbox"
                      checked={selectedServiceIds.includes(s.id)}
                      onChange={() => toggleService(s.id)}
                      className="rounded border-white/20 bg-navy-950 text-orange-400 focus:ring-orange-400/40"
                    />
                    {s.name}
                  </label>
                ))}
              </div>
            )}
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
              {saving ? "Salvando..." : "Salvar cláusula"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
