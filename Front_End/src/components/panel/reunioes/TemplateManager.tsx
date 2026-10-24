"use client";

import { useRef, useState } from "react";
import { Plus, Trash2, Copy, Pencil, Loader2, X, Braces } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { AdvancedJsonEditor } from "@frontend/components/panel/shared/AdvancedJsonEditor";
import { TemplateVariablePicker } from "@frontend/components/panel/shared/TemplateVariablePicker";
import { TemplateVariablePreview } from "@frontend/components/panel/shared/TemplateVariablePreview";
import { templateSchema } from "@backend/lib/reunioes/validation";
import type { TemplateInput } from "@backend/lib/reunioes/validation";
import type {
  MeetingQuestion,
  MeetingTemplateDTO,
  QuestionType,
  TemplateItem,
} from "@backend/lib/reunioes/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { MEETING_VARIABLE_CATEGORIES } from "@backend/lib/templates/registry";

/** Exemplo pra quem está criando um template do zero (botão "Usar exemplo"
 *  do editor avançado) — formato REAL do schema, não inventado. */
const MEETING_TEMPLATE_JSON_EXAMPLE: TemplateInput = {
  name: "Reunião de implantação",
  description: "Pauta padrão de kickoff de projeto",
  space: null,
  questions: [
    {
      id: "participantes",
      label: "Participantes",
      type: "textarea",
      required: true,
    },
    {
      id: "escopo",
      label: "Escopo definido?",
      type: "select",
      options: ["Sim", "Não", "Parcial"],
    },
  ],
  defaultItems: [
    { text: "Confirmar prazos" },
    { text: "Definir responsáveis" },
  ],
};

function slug(label: string): string {
  return (
    label
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 40) || `q_${Math.random().toString(36).slice(2, 7)}`
  );
}

interface EditorState {
  id?: string; // presente = editando um custom
  name: string;
  description: string;
  scopeAll: boolean;
  questions: MeetingQuestion[];
  defaultItems: TemplateItem[];
  builtinSlug?: string;
}

const emptyEditor = (): EditorState => ({
  name: "",
  description: "",
  scopeAll: true,
  questions: [],
  defaultItems: [],
});

/**
 * Gerenciador de templates de reunião: lista built-in + customizados, permite
 * duplicar um pronto, criar do zero, editar e apagar os customizados.
 */
export function TemplateManager({
  space,
  templates,
  onClose,
  onChanged,
}: {
  space: SpaceConfig;
  templates: MeetingTemplateDTO[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showJsonEditor, setShowJsonEditor] = useState(false);
  const questionInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const itemInputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const startNew = () => setEditor(emptyEditor());

  const startDuplicate = (t: MeetingTemplateDTO) =>
    setEditor({
      name: `${t.name} (cópia)`,
      description: t.description ?? "",
      scopeAll: true,
      questions: t.questions.map((q) => ({ ...q })),
      defaultItems: t.defaultItems.map((i) => ({ ...i })),
      builtinSlug: t.builtin ? t.ref : undefined,
    });

  const startEdit = (t: MeetingTemplateDTO) =>
    setEditor({
      id: t.ref,
      name: t.name,
      description: t.description ?? "",
      scopeAll: !t.space,
      questions: t.questions.map((q) => ({ ...q })),
      defaultItems: t.defaultItems.map((i) => ({ ...i })),
    });

  const remove = async (t: MeetingTemplateDTO) => {
    if (!confirm(`Apagar o template "${t.name}"?`)) return;
    await fetch(`/api/painel/reunioes/templates/${t.ref}`, {
      method: "DELETE",
    });
    onChanged();
  };

  const save = async () => {
    if (!editor) return;
    if (editor.name.trim().length < 2) {
      setError("Dê um nome ao template.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: editor.name.trim(),
        description: editor.description.trim() || undefined,
        space: editor.scopeAll ? null : space.id,
        questions: editor.questions
          .filter((q) => q.label.trim())
          .map((q) => ({ ...q, id: q.id || slug(q.label) })),
        defaultItems: editor.defaultItems.filter((i) => i.text.trim()),
        builtinSlug: editor.builtinSlug,
      };
      const url = editor.id
        ? `/api/painel/reunioes/templates/${editor.id}`
        : "/api/painel/reunioes/templates";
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
      onChanged();
    } finally {
      setSaving(false);
    }
  };

  // --- Editor de perguntas/itens ---
  const addQuestion = () =>
    setEditor((e) =>
      e
        ? {
            ...e,
            questions: [
              ...e.questions,
              { id: "", label: "", type: "textarea" as QuestionType },
            ],
          }
        : e,
    );
  const setQuestion = (i: number, patch: Partial<MeetingQuestion>) =>
    setEditor((e) =>
      e
        ? {
            ...e,
            questions: e.questions.map((q, idx) =>
              idx === i ? { ...q, ...patch } : q,
            ),
          }
        : e,
    );
  const removeQuestion = (i: number) =>
    setEditor((e) =>
      e ? { ...e, questions: e.questions.filter((_, idx) => idx !== i) } : e,
    );

  const addItem = () =>
    setEditor((e) =>
      e ? { ...e, defaultItems: [...e.defaultItems, { text: "" }] } : e,
    );
  const setItem = (i: number, text: string) =>
    setEditor((e) =>
      e
        ? {
            ...e,
            defaultItems: e.defaultItems.map((it, idx) =>
              idx === i ? { text } : it,
            ),
          }
        : e,
    );
  const removeItem = (i: number) =>
    setEditor((e) =>
      e
        ? { ...e, defaultItems: e.defaultItems.filter((_, idx) => idx !== i) }
        : e,
    );

  // Mesma forma que `save()` já monta pro payload da API — reaproveitada
  // aqui pro modo JSON em vez de duplicada. `space`/`scopeAll` (conceito só
  // de UI) viram o campo real do schema (`space: SpaceId | null`).
  const editorToInput = (e: EditorState): TemplateInput => ({
    name: e.name.trim(),
    description: e.description.trim() || undefined,
    space: e.scopeAll ? null : (space.id as TemplateInput["space"]),
    questions: e.questions,
    defaultItems: e.defaultItems,
    builtinSlug: e.builtinSlug,
  });

  const inputToEditor = (
    input: TemplateInput,
    id: string | undefined,
  ): EditorState => ({
    id,
    name: input.name,
    description: input.description ?? "",
    scopeAll: !input.space,
    questions: input.questions,
    defaultItems: input.defaultItems,
    builtinSlug: input.builtinSlug,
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
            categories={MEETING_VARIABLE_CATEGORIES}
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
            Salvar template
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <Modal title="Templates de reunião" onClose={onClose} footer={editorFooter}>
      {!editor ? (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={startNew}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5"
            >
              <Plus className="h-4 w-4" />
              Novo template
            </button>
          </div>
          <ul className="space-y-2">
            {templates.map((t) => (
              <li
                key={t.ref}
                className="flex items-center gap-3 rounded-lg border border-white/10 bg-navy-950/40 p-3"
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
                  </p>
                  <p className="text-[11px] text-navy-100/40">
                    {t.questions.length} pergunta(s) · {t.defaultItems.length}{" "}
                    item(ns)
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
        </div>
      ) : (
        <div className="flex h-full min-h-0 flex-col gap-4">
          <input
            type="text"
            value={editor.name}
            onChange={(e) => setEditor({ ...editor, name: e.target.value })}
            placeholder="Nome do template"
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none"
          />
          <input
            type="text"
            value={editor.description}
            onChange={(e) =>
              setEditor({ ...editor, description: e.target.value })
            }
            placeholder="Descrição curta (opcional)"
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none"
          />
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

          {/* Perguntas + Itens padrão compartilham UMA região de scroll (em
           *  vez de duas independentes) — evita metade da área ficar vazia
           *  quando uma lista é bem menor que a outra; nome/descrição/checkbox
           *  acima ficam sempre visíveis, sem altura fixa em pixels. */}
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
            {/* Perguntas */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-navy-100/50">
                  Perguntas
                </p>
                <button
                  type="button"
                  onClick={addQuestion}
                  className="inline-flex items-center gap-1 text-xs text-emerald-300 hover:text-emerald-200"
                >
                  <Plus className="h-3.5 w-3.5" /> pergunta
                </button>
              </div>
              <ul className="space-y-2">
                {editor.questions.map((q, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2">
                    <input
                      ref={(el) => {
                        questionInputRefs.current[i] = el;
                      }}
                      type="text"
                      value={q.label}
                      onChange={(e) =>
                        setQuestion(i, { label: e.target.value })
                      }
                      placeholder="Rótulo da pergunta"
                      className="min-w-[140px] flex-1 rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none"
                    />
                    <TemplateVariablePicker
                      compact
                      categories={MEETING_VARIABLE_CATEGORIES}
                      inputRef={{
                        current: questionInputRefs.current[i] ?? null,
                      }}
                      value={q.label}
                      onChange={(next) => setQuestion(i, { label: next })}
                    />
                    <select
                      value={q.type}
                      onChange={(e) =>
                        setQuestion(i, { type: e.target.value as QuestionType })
                      }
                      className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white focus:border-emerald-400/60 focus:outline-none"
                    >
                      <option value="text">Texto curto</option>
                      <option value="textarea">Texto longo</option>
                      <option value="select">Seleção</option>
                    </select>
                    {q.type === "select" && (
                      <input
                        type="text"
                        value={(q.options ?? []).join(", ")}
                        onChange={(e) =>
                          setQuestion(i, {
                            options: e.target.value
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="opções, separadas, por vírgula"
                        className="min-w-[140px] flex-1 rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => removeQuestion(i)}
                      className="rounded p-1 text-navy-100/40 hover:bg-red-500/10 hover:text-red-300"
                      aria-label="Remover pergunta"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {/* Itens padrão */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-navy-100/50">
                  Checklist inicial
                </p>
                <button
                  type="button"
                  onClick={addItem}
                  className="inline-flex items-center gap-1 text-xs text-emerald-300 hover:text-emerald-200"
                >
                  <Plus className="h-3.5 w-3.5" /> item
                </button>
              </div>
              <ul className="space-y-2">
                {editor.defaultItems.map((it, i) => (
                  <li key={i} className="flex items-center gap-2">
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
                      categories={MEETING_VARIABLE_CATEGORIES}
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
        </div>
      )}

      {showJsonEditor && editor && (
        <AdvancedJsonEditor
          title="Template de reunião — JSON"
          value={editorToInput(editor)}
          schema={templateSchema}
          example={MEETING_TEMPLATE_JSON_EXAMPLE}
          variableCategories={MEETING_VARIABLE_CATEGORIES}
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
