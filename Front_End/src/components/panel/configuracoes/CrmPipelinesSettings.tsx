"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { CRM_COLORS, type CrmColor } from "@backend/lib/crm/constants";
import {
  STAGE_CATEGORIES,
  STAGE_CATEGORY_LABELS,
} from "@backend/lib/crm/pipelines/types";
import type {
  PipelineDTO,
  PipelineStageDTO,
} from "@backend/lib/crm/pipelines/types";

/** Gerência (CRUD) de pipelines/etapas configuráveis do CRM. Admin. */
export function CrmPipelinesSettings() {
  const [pipelines, setPipelines] = useState<PipelineDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/painel/crm/pipelines?includeInactive=1");
      const j = r.ok ? await r.json() : { pipelines: [] };
      setPipelines(j.pipelines ?? []);
      setExpanded((prev) => {
        if (prev.size > 0) return prev;
        const first = j.pipelines?.[0]?.id;
        return first ? new Set([first]) : prev;
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const onPipelineSaved = (saved: PipelineDTO) => {
    setPipelines((prev) => {
      const idx = prev.findIndex((p) => p.id === saved.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      }
      return [...prev, saved].sort((a, b) => a.order - b.order);
    });
    setShowForm(false);
  };

  const archivePipeline = async (p: PipelineDTO) => {
    const r = await fetch(`/api/painel/crm/pipelines/${p.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active: !p.active }),
    });
    if (r.ok) onPipelineSaved((await r.json()).pipeline as PipelineDTO);
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-xs text-navy-100/50">
          Cada pipeline tem suas próprias etapas — negócios em espera ficam
          exatamente onde estavam ao criar um pipeline novo.
        </p>
        {!showForm && (
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/15"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo pipeline
          </button>
        )}
      </div>

      {showForm && (
        <PipelineForm
          onClose={() => setShowForm(false)}
          onSaved={onPipelineSaved}
        />
      )}

      {loading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
        </div>
      ) : (
        <ul className="space-y-3">
          {pipelines.map((p) => (
            <li
              key={p.id}
              className={`rounded-xl border border-white/10 ${p.active ? "bg-white/5" : "bg-white/[0.02] opacity-60"}`}
            >
              <div className="flex items-center gap-2 p-3">
                <button
                  type="button"
                  onClick={() => toggleExpanded(p.id)}
                  className="flex flex-1 items-center gap-2 text-left"
                >
                  {expanded.has(p.id) ? (
                    <ChevronDown className="h-4 w-4 text-navy-100/50" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-navy-100/50" />
                  )}
                  <span className="text-sm font-medium text-white">
                    {p.name}
                  </span>
                  {p.isDefault && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                      Padrão
                    </span>
                  )}
                  <span className="text-xs text-navy-100/40">
                    {p.stages.length} etapa{p.stages.length === 1 ? "" : "s"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => archivePipeline(p)}
                  aria-label={p.active ? "Arquivar" : "Reativar"}
                  className="shrink-0 rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {p.active ? (
                    <Archive className="h-4 w-4" />
                  ) : (
                    <ArchiveRestore className="h-4 w-4" />
                  )}
                </button>
              </div>
              {expanded.has(p.id) && (
                <div className="border-t border-white/10 p-3">
                  <StagesManager pipeline={p} onChanged={onPipelineSaved} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PipelineForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (p: PipelineDTO) => void;
}) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await fetch("/api/painel/crm/pipelines", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        setError(j.error ?? "Não foi possível criar.");
        return;
      }
      onSaved((await r.json()).pipeline as PipelineDTO);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mb-3 space-y-3 rounded-xl border border-white/10 bg-navy-950/40 p-4">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Nome do pipeline (ex.: Sites e Landing Pages)"
        maxLength={80}
        className="w-full rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none"
      />
      <p className="text-[11px] text-navy-100/40">
        Nasce com as 7 etapas padrão (Novo Lead → Perdido) —
        edite/reordene/apague como quiser.
      </p>
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving || !name.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Criar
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

function StagesManager({
  pipeline,
  onChanged,
}: {
  pipeline: PipelineDTO;
  onChanged: (p: PipelineDTO) => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<PipelineStageDTO | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refetch = async () => {
    const r = await fetch(`/api/painel/crm/pipelines/${pipeline.id}`);
    if (r.ok) onChanged((await r.json()).pipeline as PipelineDTO);
  };

  const stages = [...pipeline.stages].sort((a, b) => a.order - b.order);

  const move = async (stage: PipelineStageDTO, direction: -1 | 1) => {
    const idx = stages.findIndex((s) => s.id === stage.id);
    const neighbor = stages[idx + direction];
    if (!neighbor) return;
    const reordered = [...stages];
    [reordered[idx], reordered[idx + direction]] = [
      reordered[idx + direction],
      reordered[idx],
    ];
    await fetch(`/api/painel/crm/pipelines/${pipeline.id}/etapas/reordenar`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stageIds: reordered.map((s) => s.id) }),
    });
    await refetch();
  };

  const toggleActive = async (stage: PipelineStageDTO) => {
    setBusyId(stage.id);
    await fetch(`/api/painel/crm/etapas/${stage.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active: !stage.active }),
    });
    await refetch();
    setBusyId(null);
  };

  const remove = async (stage: PipelineStageDTO) => {
    setError(null);
    setBusyId(stage.id);
    const r = await fetch(`/api/painel/crm/etapas/${stage.id}`, {
      method: "DELETE",
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      setError(j.error ?? "Não foi possível excluir a etapa.");
    } else {
      await refetch();
    }
    setBusyId(null);
  };

  return (
    <div className="space-y-2">
      {error && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </p>
      )}
      {stages.map((s, i) => (
        <div
          key={s.id}
          className={`flex items-center gap-2 rounded-lg border border-white/10 p-2 ${
            s.active ? "" : "opacity-50"
          }`}
        >
          <span
            className="h-3 w-3 shrink-0 rounded-full"
            style={{ backgroundColor: s.color ?? "#4b5563" }}
          />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-1.5 text-sm text-white">
              {s.name}
              {s.isInitial && (
                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                  Inicial
                </span>
              )}
              {(s.category === "WON" || s.category === "LOST") && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] ${
                    s.category === "WON"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-red-500/15 text-red-300"
                  }`}
                >
                  {STAGE_CATEGORY_LABELS[s.category]}
                </span>
              )}
            </p>
            <p className="text-[11px] text-navy-100/40">
              {STAGE_CATEGORY_LABELS[s.category]}
              {s.dealCount ? ` · ${s.dealCount} negócio(s)` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => move(s, -1)}
            disabled={i === 0}
            aria-label="Mover para cima"
            className="shrink-0 rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10 hover:text-white disabled:opacity-20"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => move(s, 1)}
            disabled={i === stages.length - 1}
            aria-label="Mover para baixo"
            className="shrink-0 rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10 hover:text-white disabled:opacity-20"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(s);
              setShowForm(true);
            }}
            aria-label="Editar"
            className="shrink-0 rounded-lg p-1.5 text-navy-100/50 hover:bg-white/10 hover:text-white"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => toggleActive(s)}
            disabled={busyId === s.id}
            className="shrink-0 rounded-lg px-2 py-1 text-[11px] text-navy-100/50 hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            {s.active ? "Desativar" : "Reativar"}
          </button>
          <button
            type="button"
            onClick={() => remove(s)}
            disabled={busyId === s.id}
            aria-label="Excluir"
            className="shrink-0 rounded-lg p-1.5 text-navy-100/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}

      {showForm ? (
        <StageForm
          pipelineId={pipeline.id}
          editing={editing}
          onClose={() => {
            setShowForm(false);
            setEditing(null);
          }}
          onSaved={async () => {
            setShowForm(false);
            setEditing(null);
            await refetch();
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
        >
          <Plus className="h-3.5 w-3.5" />
          Nova etapa
        </button>
      )}
    </div>
  );
}

function StageForm({
  pipelineId,
  editing,
  onClose,
  onSaved,
}: {
  pipelineId: string;
  editing: PipelineStageDTO | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? "");
  const [category, setCategory] = useState(editing?.category ?? "NEW_LEAD");
  const [color, setColor] = useState<CrmColor | undefined>(
    (editing?.color as CrmColor | null) ?? undefined,
  );
  const [isInitial, setIsInitial] = useState(editing?.isInitial ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const isEdit = Boolean(editing);
      const url = isEdit
        ? `/api/painel/crm/etapas/${editing?.id}`
        : `/api/painel/crm/pipelines/${pipelineId}/etapas`;
      const r = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, category, color, isInitial }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        setError(j.error ?? "Não foi possível salvar.");
        return;
      }
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    "w-full rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none";

  return (
    <div className="space-y-3 rounded-xl border border-white/10 bg-navy-950/40 p-4">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Nome da etapa"
        maxLength={60}
        className={inputCls}
      />
      <div>
        <p className="mb-1.5 text-[11px] text-navy-100/40">
          Categoria (define o que a etapa representa no funil)
        </p>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as typeof category)}
          className={inputCls}
        >
          {STAGE_CATEGORIES.map((c) => (
            <option key={c} value={c} className="bg-navy-950">
              {STAGE_CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <p className="mb-1.5 text-[11px] text-navy-100/40">Cor</p>
        <div className="flex flex-wrap gap-1.5">
          {CRM_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c === color ? undefined : c)}
              aria-label={`Cor ${c}`}
              className={`h-6 w-6 rounded-full transition-transform ${
                color === c
                  ? "scale-110 ring-2 ring-white/60 ring-offset-2 ring-offset-navy-950"
                  : ""
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
      </div>
      <label className="flex items-center gap-2 text-xs text-navy-100/70">
        <input
          type="checkbox"
          checked={isInitial}
          onChange={(e) => setIsInitial(e.target.checked)}
          className="rounded border-white/20 bg-navy-900"
        />
        Etapa inicial (onde negócios novos deste pipeline nascem)
      </label>

      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving || !name.trim()}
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
