"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Pencil, Plus, Trash2, Zap } from "lucide-react";
import type { QuickReplyDTO } from "@backend/lib/whatsapp/quick-replies/types";
import { optimisticAction } from "@frontend/components/panel/shared/optimistic";

/** Gerência (CRUD) dos atalhos de mensagem rápida do espaço ativo. Admin. */
export function QuickRepliesSettings({
  space,
  spaceName,
}: {
  space: string;
  spaceName: string;
}) {
  const [items, setItems] = useState<QuickReplyDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<QuickReplyDTO | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(
        `/api/painel/whatsapp/quick-replies?space=${space}`,
      );
      const j = r.ok ? await r.json() : { quickReplies: [] };
      setItems(j.quickReplies ?? []);
    } catch {
      /* silencioso */
    } finally {
      setLoading(false);
    }
  }, [space]);

  useEffect(() => {
    void load();
  }, [load]);

  // Feature-045.6: já sumia na hora, mas não voltava se o servidor
  // recusasse — agora desfaz com aviso.
  const remove = async (id: string) => {
    const before = items;
    await optimisticAction({
      apply: () => setItems((prev) => prev.filter((x) => x.id !== id)),
      rollback: () => setItems(before),
      request: () =>
        fetch(`/api/painel/whatsapp/quick-replies/${id}`, { method: "DELETE" }),
      errorMessage: "Não foi possível excluir a resposta rápida.",
    });
  };

  const onSaved = (saved: QuickReplyDTO) => {
    setItems((prev) => {
      const idx = prev.findIndex((x) => x.id === saved.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      }
      return [...prev, saved];
    });
    setShowForm(false);
    setEditing(null);
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-xs text-navy-100/50">
          Espaço: <span className="text-navy-100/80">{spaceName}</span>
        </p>
        {!showForm && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/15"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo atalho
          </button>
        )}
      </div>

      {showForm && (
        <QuickReplyForm
          space={space}
          editing={editing}
          onClose={() => {
            setShowForm(false);
            setEditing(null);
          }}
          onSaved={onSaved}
        />
      )}

      {loading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
        </div>
      ) : items.length === 0 ? (
        <p className="py-4 text-center text-xs text-navy-100/30">
          Nenhum atalho ainda. Crie um para agilizar o atendimento.
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((q) => (
            <li
              key={q.id}
              className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-3"
            >
              <Zap className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium text-white">
                  {q.title}
                  {q.shortcut && (
                    <span className="rounded bg-white/10 px-1 text-[10px] text-navy-100/50">
                      {q.shortcut}
                    </span>
                  )}
                </p>
                <p className="mt-0.5 line-clamp-2 text-xs text-navy-100/50">
                  {q.text}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditing(q);
                  setShowForm(true);
                }}
                aria-label="Editar"
                className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => remove(q.id)}
                aria-label="Excluir"
                className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-red-500/10 hover:text-red-300"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function QuickReplyForm({
  space,
  editing,
  onClose,
  onSaved,
}: {
  space: string;
  editing: QuickReplyDTO | null;
  onClose: () => void;
  onSaved: (saved: QuickReplyDTO) => void;
}) {
  const [title, setTitle] = useState(editing?.title ?? "");
  const [shortcut, setShortcut] = useState(editing?.shortcut ?? "");
  const [text, setText] = useState(editing?.text ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const isEdit = Boolean(editing);
      const url = isEdit
        ? `/api/painel/whatsapp/quick-replies/${editing?.id}`
        : "/api/painel/whatsapp/quick-replies";
      const body = isEdit
        ? { title, shortcut, text }
        : { space, title, shortcut, text };
      const r = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        setError(j.error ?? "Não foi possível salvar.");
        return;
      }
      const j = (await r.json()) as { quickReply: QuickReplyDTO };
      onSaved(j.quickReply);
    } catch {
      setError("Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    "w-full rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none";

  return (
    <div className="mb-3 space-y-2 rounded-xl border border-white/10 bg-navy-950/40 p-4">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Título (ex.: Saudação)"
        maxLength={80}
        className={inputCls}
      />
      <input
        value={shortcut}
        onChange={(e) => setShortcut(e.target.value)}
        placeholder="Atalho (opcional, ex.: /oi)"
        maxLength={40}
        className={inputCls}
      />
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Mensagem"
        rows={3}
        maxLength={4000}
        className={`${inputCls} resize-none`}
      />
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving || !title.trim() || !text.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {editing ? "Salvar" : "Criar"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}
