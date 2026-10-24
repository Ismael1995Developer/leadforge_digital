"use client";

import { useEffect, useRef, useState } from "react";
import {
  Plus,
  Trash2,
  Copy,
  Pencil,
  Loader2,
  X,
  Eye,
  EyeOff,
  Braces,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { AdvancedJsonEditor } from "@frontend/components/panel/shared/AdvancedJsonEditor";
import { TemplateVariablePicker } from "@frontend/components/panel/shared/TemplateVariablePicker";
import { TemplateVariablePreview } from "@frontend/components/panel/shared/TemplateVariablePreview";
import { checklistTemplateSchema } from "@backend/lib/checklist-templates/validation";
import type { ChecklistTemplateInput } from "@backend/lib/checklist-templates/validation";
import type {
  ChecklistTemplateDTO,
  ChecklistTemplateItem,
} from "@backend/lib/checklist-templates/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { CHECKLIST_VARIABLE_CATEGORIES } from "@backend/lib/templates/registry";

/** Exemplo pra quem está criando um modelo do zero (botão "Usar exemplo" do
 *  editor avançado) — formato REAL do schema, não inventado. */
const CHECKLIST_TEMPLATE_JSON_EXAMPLE: ChecklistTemplateInput = {
  name: "Checklist de implantação",
  description: "Passos padrão pra ativar um cliente novo",
  category: "Onboarding",
  space: null,
  items: [
    { text: "Levantar requisitos" },
    { text: "Configurar ambiente" },
    { text: "Validar integração" },
  ],
};

interface EditorState {
  id?: string; // presente = editando um custom
  name: string;
  description: string;
  category: string;
  scopeAll: boolean;
  items: ChecklistTemplateItem[];
}

const emptyEditor = (): EditorState => ({
  name: "",
  description: "",
  category: "",
  scopeAll: true,
  items: [],
});

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none";

/**
 * Área de gerenciamento dos Modelos de Checklist: lista built-in +
 * customizados (inclusive desativados), permite duplicar um pronto, criar do
 * zero, editar/ativar/desativar/apagar os customizados. Modelos built-in não
 * têm linha no banco — não há como apagá-los definitivamente, só duplicar.
 */
export function ChecklistTemplateManager({
  space,
  onClose,
}: {
  space: SpaceConfig;
  onClose: () => void;
}) {
  const [templates, setTemplates] = useState<ChecklistTemplateDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showJsonEditor, setShowJsonEditor] = useState(false);
  const itemInputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const load = () => {
    setLoading(true);
    fetch("/api/painel/checklist-templates?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setTemplates(j?.templates ?? []))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const startNew = () => setEditor(emptyEditor());

  const startDuplicate = (t: ChecklistTemplateDTO) =>
    setEditor({
      name: `${t.name} (cópia)`,
      description: t.description ?? "",
      category: t.category ?? "",
      scopeAll: true,
      items: t.items.map((i) => ({ ...i })),
    });

  const startEdit = (t: ChecklistTemplateDTO) =>
    setEditor({
      id: t.ref,
      name: t.name,
      description: t.description ?? "",
      category: t.category ?? "",
      scopeAll: !t.space,
      items: t.items.map((i) => ({ ...i })),
    });

  const remove = async (t: ChecklistTemplateDTO) => {
    if (!confirm(`Apagar o modelo "${t.name}"?`)) return;
    await fetch(`/api/painel/checklist-templates/${t.ref}`, {
      method: "DELETE",
    });
    load();
  };

  const toggleActive = async (t: ChecklistTemplateDTO) => {
    await fetch(`/api/painel/checklist-templates/${t.ref}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !t.active }),
    });
    load();
  };

  const save = async () => {
    if (!editor) return;
    if (editor.name.trim().length < 2) {
      setError("Dê um nome ao modelo.");
      return;
    }
    const items = editor.items.filter((i) => i.text.trim());
    if (items.length === 0) {
      setError("Adicione ao menos um item.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: editor.name.trim(),
        description: editor.description.trim() || undefined,
        category: editor.category.trim() || undefined,
        space: editor.scopeAll ? null : space.id,
        items,
      };
      const url = editor.id
        ? `/api/painel/checklist-templates/${editor.id}`
        : "/api/painel/checklist-templates";
      const res = await fetch(url, {
        method: editor.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error ?? "Não foi possível salvar.");
        return;
      }
      setEditor(null);
      load();
    } finally {
      setSaving(false);
    }
  };

  const addItem = () =>
    setEditor((e) => (e ? { ...e, items: [...e.items, { text: "" }] } : e));
  const setItem = (i: number, text: string) =>
    setEditor((e) =>
      e
        ? {
            ...e,
            items: e.items.map((it, idx) => (idx === i ? { text } : it)),
          }
        : e,
    );
  const removeItem = (i: number) =>
    setEditor((e) =>
      e ? { ...e, items: e.items.filter((_, idx) => idx !== i) } : e,
    );
  const moveItem = (i: number, dir: -1 | 1) =>
    setEditor((e) => {
      if (!e) return e;
      const j = i + dir;
      if (j < 0 || j >= e.items.length) return e;
      const items = [...e.items];
      [items[i], items[j]] = [items[j], items[i]];
      return { ...e, items };
    });

  // Mesma conversão que `save()` já faz pro payload da API — reaproveitada
  // aqui pro modo JSON em vez de duplicada. `space`/`scopeAll` (conceito só
  // de UI) viram o campo real do schema (`space: SpaceId | null`).
  const editorToInput = (e: EditorState): ChecklistTemplateInput => ({
    name: e.name.trim(),
    description: e.description.trim() || undefined,
    category: e.category.trim() || undefined,
    space: e.scopeAll ? null : (space.id as ChecklistTemplateInput["space"]),
    items: e.items,
  });

  const inputToEditor = (
    input: ChecklistTemplateInput,
    id: string | undefined,
  ): EditorState => ({
    id,
    name: input.name,
    description: input.description ?? "",
    category: input.category ?? "",
    scopeAll: !input.space,
    items: input.items,
  });

  const editorFooter = editor && (
    <div className="space-y-2">
      {error && <p className="text-sm text-red-400">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowJsonEditor(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Braces className="h-3.5 w-3.5" />
            Edição avançada (JSON)
          </button>
          <TemplateVariablePreview
            text={JSON.stringify(editorToInput(editor))}
            categories={CHECKLIST_VARIABLE_CATEGORIES}
          />
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setEditor(null)}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:bg-white/5"
          >
            Voltar
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-60`}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Salvar modelo
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <Modal title="Modelos de checklist" onClose={onClose} footer={editorFooter}>
      {!editor ? (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={startNew}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5"
            >
              <Plus className="h-4 w-4" />
              Novo modelo
            </button>
          </div>
          {loading ? (
            <p className="py-6 text-center text-sm text-navy-100/40">
              Carregando...
            </p>
          ) : (
            <ul className="max-h-[55vh] space-y-2 overflow-y-auto">
              {templates.map((t) => (
                <li
                  key={t.ref}
                  className={`flex items-center gap-3 rounded-lg border border-white/10 bg-navy-950/40 p-3 ${
                    !t.active ? "opacity-50" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-white">
                      {t.name}
                      {t.builtin && (
                        <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium uppercase text-navy-100/50">
                          pronto
                        </span>
                      )}
                      {!t.builtin && t.space && (
                        <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium uppercase text-navy-100/50">
                          só {space.name}
                        </span>
                      )}
                      {!t.active && (
                        <span className="ml-2 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase text-red-300">
                          inativo
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-navy-100/40">
                      {t.category ? `${t.category} · ` : ""}
                      {t.items.length} item(ns)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => startDuplicate(t)}
                    className="rounded p-1.5 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                    title="Duplicar"
                  >
                    <Copy className="h-4 w-4" />
                  </button>
                  {!t.builtin && (
                    <>
                      <button
                        type="button"
                        onClick={() => toggleActive(t)}
                        className="rounded p-1.5 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                        title={t.active ? "Desativar" : "Ativar"}
                      >
                        {t.active ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(t)}
                        className="rounded p-1.5 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                        title="Editar"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(t)}
                        className="rounded p-1.5 text-navy-100/40 transition-colors hover:bg-red-500/10 hover:text-red-300"
                        title="Apagar"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="flex h-full min-h-0 flex-col gap-4">
          <input
            type="text"
            value={editor.name}
            onChange={(e) => setEditor({ ...editor, name: e.target.value })}
            placeholder="Nome do modelo"
            className={inputCls}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={editor.description}
              onChange={(e) =>
                setEditor({ ...editor, description: e.target.value })
              }
              placeholder="Descrição curta (opcional)"
              className={inputCls}
            />
            <input
              type="text"
              value={editor.category}
              onChange={(e) =>
                setEditor({ ...editor, category: e.target.value })
              }
              placeholder="Categoria (opcional)"
              className={inputCls}
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-navy-100/60">
            <input
              type="checkbox"
              checked={editor.scopeAll}
              onChange={(e) =>
                setEditor({ ...editor, scopeAll: e.target.checked })
              }
              className="accent-emerald-500"
            />
            Disponível em todos os espaços (desmarque para só {space.name})
          </label>

          {/* Itens — região própria de scroll (flex-1/min-h-0, sem altura
           *  fixa): cresce até o espaço disponível no corpo do Modal e só
           *  então rola; nome/descrição/categoria acima ficam sempre visíveis. */}
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="mb-2 flex shrink-0 items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-navy-100/50">
                Itens
              </p>
              <button
                type="button"
                onClick={addItem}
                className="inline-flex items-center gap-1 text-xs text-emerald-300 hover:text-emerald-200"
              >
                <Plus className="h-3.5 w-3.5" /> item
              </button>
            </div>
            <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {editor.items.map((it, i) => (
                <li key={i} className="flex items-center gap-1.5">
                  <div className="flex flex-col">
                    <button
                      type="button"
                      onClick={() => moveItem(i, -1)}
                      disabled={i === 0}
                      className="text-navy-100/30 hover:text-white disabled:opacity-20"
                      aria-label="Mover para cima"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      onClick={() => moveItem(i, 1)}
                      disabled={i === editor.items.length - 1}
                      className="text-navy-100/30 hover:text-white disabled:opacity-20"
                      aria-label="Mover para baixo"
                    >
                      ▼
                    </button>
                  </div>
                  <input
                    ref={(el) => {
                      itemInputRefs.current[i] = el;
                    }}
                    type="text"
                    value={it.text}
                    onChange={(e) => setItem(i, e.target.value)}
                    placeholder="Item do checklist"
                    className="flex-1 rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none"
                  />
                  <TemplateVariablePicker
                    compact
                    categories={CHECKLIST_VARIABLE_CATEGORIES}
                    inputRef={{ current: itemInputRefs.current[i] ?? null }}
                    value={it.text}
                    onChange={(next) => setItem(i, next)}
                  />
                  <button
                    type="button"
                    onClick={() => removeItem(i)}
                    className="rounded p-1 text-navy-100/40 hover:bg-red-500/10 hover:text-red-300"
                    aria-label="Remover item"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {showJsonEditor && editor && (
        <AdvancedJsonEditor
          title="Modelo de checklist — JSON"
          value={editorToInput(editor)}
          schema={checklistTemplateSchema}
          example={CHECKLIST_TEMPLATE_JSON_EXAMPLE}
          variableCategories={CHECKLIST_VARIABLE_CATEGORIES}
          onApply={(data) => {
            setEditor(inputToEditor(data, editor.id));
            setError(null);
          }}
          onClose={() => setShowJsonEditor(false)}
        />
      )}
    </Modal>
  );
}
