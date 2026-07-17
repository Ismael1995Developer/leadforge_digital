"use client";

import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  Pencil,
  Plus,
  Star,
  Trash2,
  X,
} from "lucide-react";
import type { ContractTemplateDTO } from "@/lib/contratos/template-types";
import { TEMPLATE_PLACEHOLDERS } from "@/lib/contratos/template-types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

export function ContractTemplatesSettings() {
  const [templates, setTemplates] = useState<ContractTemplateDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showPlaceholders, setShowPlaceholders] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fetchTemplates = () => {
    setLoading(true);
    fetch("/api/painel/modelos-contrato")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.templates && setTemplates(j.templates))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchTemplates();
  }, []);

  const startCreate = () => {
    setCreating(true);
    setEditingId(null);
    setName("");
    setContent("");
    setIsDefault(false);
    setError(null);
  };

  const startEdit = (t: ContractTemplateDTO) => {
    setEditingId(t.id);
    setCreating(false);
    setName(t.name);
    setContent(t.content);
    setIsDefault(t.isDefault);
    setError(null);
  };

  const cancel = () => {
    setCreating(false);
    setEditingId(null);
    setError(null);
  };

  const save = async () => {
    if (!name.trim()) {
      setError("Informe o nome do modelo");
      return;
    }
    if (!content.trim()) {
      setError("O conteúdo do modelo não pode estar vazio");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const url = editingId
        ? `/api/painel/modelos-contrato/${editingId}`
        : "/api/painel/modelos-contrato";
      const res = await fetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), content, isDefault }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || "Erro ao salvar");
      }
      cancel();
      fetchTemplates();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await fetch(`/api/painel/modelos-contrato/${id}`, { method: "DELETE" });
      fetchTemplates();
    } catch {}
  };

  const copyPlaceholder = async (key: string) => {
    try {
      await navigator.clipboard.writeText(key);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {}
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-navy-100/40">
        <Loader2 className="h-4 w-4 animate-spin" /> Carregando modelos...
      </div>
    );
  }

  const isEditing = creating || editingId;

  return (
    <div className="max-w-3xl space-y-4">
      {!isEditing && (
        <>
          {templates.length === 0 && (
            <p className="text-sm text-navy-100/40">
              Nenhum modelo cadastrado. O primeiro modelo padrão será criado
              automaticamente ao gerar um contrato.
            </p>
          )}
          {templates.map((t) => (
            <div
              key={t.id}
              className="rounded-xl border border-white/10 bg-white/[0.02] p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate text-sm font-semibold text-white">
                      {t.name}
                    </h3>
                    {t.isDefault && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/15 px-2 py-0.5 text-[10px] font-semibold text-orange-300">
                        <Star className="h-2.5 w-2.5" /> Padrão
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-navy-100/40">
                    {t.content.length} caracteres
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedId(expandedId === t.id ? null : t.id)
                    }
                    title="Visualizar"
                    className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    {expandedId === t.id ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => startEdit(t)}
                    title="Editar"
                    className="rounded-lg p-2 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(t.id)}
                    title="Excluir"
                    className="rounded-lg p-2 text-red-400/60 transition-colors hover:bg-red-500/10 hover:text-red-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {expandedId === t.id && (
                <pre className="mt-3 max-h-72 overflow-auto rounded-lg border border-white/5 bg-navy-950/40 p-3 font-mono text-[11px] leading-5 text-navy-100/60">
                  {t.content}
                </pre>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex items-center gap-2 rounded-lg border border-dashed border-white/15 px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:border-orange-400/40 hover:text-orange-300"
          >
            <Plus className="h-4 w-4" /> Novo modelo
          </button>
        </>
      )}

      {isEditing && (
        <div className="space-y-4 rounded-xl border border-orange-400/20 bg-orange-500/[0.03] p-5">
          <h3 className="text-sm font-semibold text-white">
            {creating ? "Novo modelo de contrato" : "Editar modelo"}
          </h3>
          <div>
            <label className="mb-1 block text-xs font-medium text-navy-100/60">
              Nome do modelo
            </label>
            <input
              className={inputCls}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Prestação de Serviços — Marketing Digital"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-navy-100/60">
                Conteúdo do contrato
              </label>
              <button
                type="button"
                onClick={() => setShowPlaceholders(!showPlaceholders)}
                className="text-xs font-medium text-orange-300 transition-colors hover:text-orange-200"
              >
                {showPlaceholders
                  ? "Esconder variáveis"
                  : "Ver variáveis disponíveis"}
              </button>
            </div>
            {showPlaceholders && (
              <div className="mb-3 rounded-lg border border-white/10 bg-navy-950/60 p-3">
                <p className="mb-2 text-[11px] text-navy-100/50">
                  Clique para copiar. Use no texto do modelo — ao gerar o
                  contrato, serão substituídas automaticamente pelos dados
                  reais.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {TEMPLATE_PLACEHOLDERS.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => copyPlaceholder(p.key)}
                      title={p.label}
                      className="inline-flex items-center gap-1 rounded border border-white/10 bg-navy-950/80 px-2 py-1 font-mono text-[10px] text-orange-200 transition-colors hover:border-orange-400/30 hover:bg-orange-500/10"
                    >
                      {copiedKey === p.key ? (
                        <Check className="h-2.5 w-2.5 text-emerald-300" />
                      ) : (
                        <Copy className="h-2.5 w-2.5" />
                      )}
                      {p.key}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <textarea
              rows={20}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className={`${inputCls} resize-y font-mono text-xs leading-6`}
              placeholder="Cole ou escreva o modelo do contrato aqui..."
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-navy-100/70">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-navy-950/60"
            />
            Definir como modelo padrão
          </label>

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
              {saving ? "Salvando..." : "Salvar modelo"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
