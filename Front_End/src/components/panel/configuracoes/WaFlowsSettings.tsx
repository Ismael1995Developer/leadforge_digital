"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Workflow,
} from "lucide-react";
import { cn } from "@/utils/utils";
import type { WaFlowDTO } from "@backend/lib/whatsapp/flows/types";

/** Gerência (CRUD) dos fluxos automáticos de WhatsApp do espaço ativo. Admin. */
export function WaFlowsSettings({
  space,
  spaceName,
}: {
  space: string;
  spaceName: string;
}) {
  const [items, setItems] = useState<WaFlowDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<WaFlowDTO | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/painel/whatsapp/flows?space=${space}`);
      const j = r.ok ? await r.json() : { flows: [] };
      setItems(j.flows ?? []);
    } catch {
      /* silencioso */
    } finally {
      setLoading(false);
    }
  }, [space]);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (id: string) => {
    if (!confirm("Excluir este fluxo? Essa ação não pode ser desfeita.")) {
      return;
    }
    setItems((prev) => prev.filter((x) => x.id !== id));
    await fetch(`/api/painel/whatsapp/flows/${id}`, { method: "DELETE" });
  };

  const toggleActive = async (flow: WaFlowDTO) => {
    await fetch(`/api/painel/whatsapp/flows/${flow.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active: !flow.active }),
    });
    // Ativar um fluxo desativa os outros do mesmo espaço no servidor —
    // recarrega a lista inteira em vez de tentar espelhar isso localmente.
    void load();
  };

  const onSaved = () => {
    setShowForm(false);
    setEditing(null);
    void load();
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
            Novo fluxo
          </button>
        )}
      </div>

      {showForm && (
        <FlowForm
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
          Nenhum fluxo ainda. Crie um pra automatizar o primeiro contato.
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((f) => (
            <li
              key={f.id}
              className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-3"
            >
              <Workflow className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium text-white">
                  {f.name}
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10px]",
                      f.active
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-white/10 text-navy-100/40",
                    )}
                  >
                    {f.active ? "Ativo" : "Inativo"}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-navy-100/50">
                  {f.steps.length} passo{f.steps.length === 1 ? "" : "s"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void toggleActive(f)}
                className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/10 hover:text-white"
              >
                {f.active ? "Desativar" : "Ativar"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditing(f);
                  setShowForm(true);
                }}
                aria-label="Editar"
                className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => void remove(f.id)}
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

interface StepDraft {
  text: string;
  waitMinutes: number;
}

function FlowForm({
  space,
  editing,
  onClose,
  onSaved,
}: {
  space: string;
  editing: WaFlowDTO | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? "");
  const [active, setActive] = useState(editing?.active ?? false);
  const [steps, setSteps] = useState<StepDraft[]>(
    editing?.steps.map((s) => ({
      text: s.text,
      waitMinutes: s.waitMinutes,
    })) ?? [{ text: "", waitMinutes: 5 }],
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateStep = (i: number, patch: Partial<StepDraft>) => {
    setSteps((prev) =>
      prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s)),
    );
  };
  const addStep = () =>
    setSteps((prev) => [...prev, { text: "", waitMinutes: 5 }]);
  const removeStep = (i: number) =>
    setSteps((prev) => prev.filter((_, idx) => idx !== i));
  const moveStep = (i: number, dir: -1 | 1) => {
    setSteps((prev) => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const copy = [...prev];
      const tmp = copy[i]!;
      copy[i] = copy[j]!;
      copy[j] = tmp;
      return copy;
    });
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const isEdit = Boolean(editing);
      const url = isEdit
        ? `/api/painel/whatsapp/flows/${editing?.id}`
        : "/api/painel/whatsapp/flows";
      const body = isEdit
        ? { name, active, steps }
        : { space, name, active, steps };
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
      onSaved();
    } catch {
      setError("Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    "w-full rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none";
  const canSave = name.trim() && steps.every((s) => s.text.trim());

  return (
    <div className="mb-3 space-y-3 rounded-xl border border-white/10 bg-navy-950/40 p-4">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Nome do fluxo (ex.: Boas-vindas)"
        maxLength={120}
        className={inputCls}
      />

      <label className="flex items-center gap-2 text-xs text-navy-100/70">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="h-4 w-4 accent-emerald-500"
        />
        Ativar este fluxo (desativa qualquer outro fluxo ativo deste espaço)
      </label>

      <div className="space-y-2">
        <p className="text-xs font-medium text-navy-100/60">
          Passos (em ordem)
        </p>
        {steps.map((step, i) => (
          <div
            key={i}
            className="rounded-lg border border-white/10 bg-navy-900/60 p-2.5"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-navy-100/50">
                Passo {i + 1}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => moveStep(i, -1)}
                  disabled={i === 0}
                  aria-label="Mover para cima"
                  className="rounded p-1 text-navy-100/40 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveStep(i, 1)}
                  disabled={i === steps.length - 1}
                  aria-label="Mover para baixo"
                  className="rounded p-1 text-navy-100/40 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-30"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                {steps.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeStep(i)}
                    aria-label="Remover passo"
                    className="rounded p-1 text-navy-100/40 transition-colors hover:bg-red-500/10 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            <textarea
              value={step.text}
              onChange={(e) => updateStep(i, { text: e.target.value })}
              placeholder="Mensagem deste passo"
              rows={2}
              maxLength={4000}
              className={`${inputCls} resize-none`}
            />
            {i < steps.length - 1 && (
              <div className="mt-1.5 flex items-center gap-2 text-[11px] text-navy-100/50">
                Esperar
                <input
                  type="number"
                  min={0}
                  max={10080}
                  value={step.waitMinutes}
                  onChange={(e) =>
                    updateStep(i, {
                      waitMinutes: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-20 rounded border border-white/10 bg-navy-950/60 px-2 py-1 text-white"
                />
                minutos antes do próximo passo
              </div>
            )}
          </div>
        ))}
        <button
          type="button"
          onClick={addStep}
          className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-white/15 px-3 py-1.5 text-xs text-navy-100/60 transition-colors hover:border-white/30 hover:text-white"
        >
          <Plus className="h-3.5 w-3.5" />
          Adicionar passo
        </button>
      </div>

      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !canSave}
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
