"use client";

/**
 * Configurações → Projetos → Modelos (Fase C2.2).
 *
 * Modelo é do tenant + espaço ativo e serve só para CRIAR projeto: editar um
 * modelo NÃO mexe em projeto já criado (o projeto copiou as tarefas). Salvar
 * substitui a lista de itens inteira, como o servidor faz.
 *
 * Cada item guarda a TABELA de tempos por complexidade — é dela que sai a
 * sugestão na criação do projeto, sem fórmula nem multiplicador.
 */

import { useCallback, useEffect, useState } from "react";
import { Loader2, Pencil, Plus, Star, Trash2 } from "lucide-react";
import type { ProjectComplexity } from "@prisma/client";
import {
  DEFAULT_PROJECT_COMPLEXITY,
  PROJECT_COMPLEXITY_LABELS,
  PROJECT_COMPLEXITY_OPTIONS,
} from "@backend/lib/planejamentos/complexity";
import type {
  ProjectTemplateDTO,
  TemplateItemInput,
} from "@backend/lib/planejamentos/templates";
import { templateItemsFromTemplate } from "@backend/lib/planejamentos/templates";
import { formatMinutes } from "@backend/lib/tickets/triage";
import { ModeloTarefas } from "@frontend/components/panel/planejamentos/ModeloTarefas";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

interface FormState {
  id: string | null;
  name: string;
  description: string;
  complexity: ProjectComplexity | "";
  active: boolean;
  isDefault: boolean;
  tasks: TemplateItemInput[];
}

const EMPTY: FormState = {
  id: null,
  name: "",
  description: "",
  // Modelo novo já nasce na complexidade padrão — configurável em seguida.
  complexity: DEFAULT_PROJECT_COMPLEXITY,
  active: true,
  isDefault: false,
  tasks: [],
};

export function ProjectTemplatesSettings() {
  const [templates, setTemplates] = useState<ProjectTemplateDTO[] | null>(null);
  const [maxMinutes, setMaxMinutes] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    fetch("/api/painel/planejamentos/templates")
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!r.ok || !j?.templates) {
          setLoadError(j?.error || "Não foi possível carregar os modelos.");
          return;
        }
        setTemplates(j.templates);
        setMaxMinutes(j.taskEstimateMaxMinutes ?? null);
      })
      .catch(() => setLoadError("Sem resposta do servidor."));
  }, []);

  useEffect(load, [load]);

  async function save() {
    if (!form) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        form.id
          ? `/api/painel/planejamentos/templates/${form.id}`
          : "/api/painel/planejamentos/templates",
        {
          method: form.id ? "PUT" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: form.name.trim(),
            description: form.description.trim() || undefined,
            complexity: form.complexity || undefined,
            active: form.active,
            isDefault: form.isDefault,
            tasks: form.tasks.map((t) => ({
              stageCode: t.stageCode,
              title: t.title.trim(),
              ...(t.description ? { description: t.description } : {}),
              estimatedMinutes: t.estimatedMinutes,
              simpleEstimatedMinutes: t.simpleEstimatedMinutes ?? null,
              mediumEstimatedMinutes: t.mediumEstimatedMinutes ?? null,
              highEstimatedMinutes: t.highEstimatedMinutes ?? null,
              veryHighEstimatedMinutes: t.veryHighEstimatedMinutes ?? null,
              requiredForStageCompletion: t.requiredForStageCompletion,
            })),
          }),
        },
      );
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        setError(j?.error || "Não foi possível salvar o modelo.");
        return;
      }
      setForm(null);
      load();
    } catch {
      setError("Falha de conexão.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(t: ProjectTemplateDTO) {
    if (!window.confirm(`Remover o modelo "${t.name}"?`)) return;
    const res = await fetch(`/api/painel/planejamentos/templates/${t.id}`, {
      method: "DELETE",
    });
    if (res.ok) load();
    else {
      const j = await res.json().catch(() => null);
      setLoadError(j?.error || "Não foi possível remover o modelo.");
    }
  }

  const limite = maxMinutes ?? Infinity;
  const canSave =
    form !== null &&
    form.name.trim().length >= 2 &&
    form.tasks.every((t) => {
      const tempos = [
        t.estimatedMinutes,
        t.simpleEstimatedMinutes,
        t.mediumEstimatedMinutes,
        t.highEstimatedMinutes,
        t.veryHighEstimatedMinutes,
      ];
      return (
        t.title.trim().length >= 2 &&
        // Ao menos um tempo, e nenhum acima do teto configurado.
        tempos.some((m) => (m ?? 0) > 0) &&
        tempos.every((m) => (m ?? 0) <= limite)
      );
    }) &&
    !saving;

  return (
    <div className="space-y-4">
      {loadError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
          <p className="text-sm text-red-300">{loadError}</p>
          <button
            type="button"
            onClick={load}
            className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 hover:bg-white/5"
          >
            Tentar de novo
          </button>
        </div>
      )}

      {!form && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setForm({ ...EMPTY })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/90 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
          >
            <Plus className="h-4 w-4" aria-hidden />
            Novo modelo
          </button>

          {templates === null ? (
            <p className="text-sm text-navy-100/40">Carregando modelos…</p>
          ) : templates.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-navy-100/50">
              Nenhum modelo cadastrado ainda.
            </p>
          ) : (
            <ul className="space-y-2">
              {templates.map((t) => (
                <li
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 p-3"
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-medium text-white">
                      {t.name}
                      {t.isDefault && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2 py-0.5 text-[10px] text-emerald-100">
                          <Star className="h-3 w-3" aria-hidden />
                          padrão
                        </span>
                      )}
                      {!t.active && (
                        <span className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] text-navy-100/60">
                          inativo
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-navy-100/50">
                      {t.taskCount} tarefa(s) ·{" "}
                      {formatMinutes(t.totalTaskMinutes)} em tarefas
                      {t.complexity
                        ? ` · ${PROJECT_COMPLEXITY_LABELS[t.complexity]}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Editar ${t.name}`}
                      onClick={() =>
                        setForm({
                          id: t.id,
                          name: t.name,
                          description: t.description ?? "",
                          complexity: t.complexity ?? "",
                          active: t.active,
                          isDefault: t.isDefault,
                          tasks: templateItemsFromTemplate(t),
                        })
                      }
                      className="rounded-md p-2 text-navy-100/60 hover:bg-white/5 hover:text-white"
                    >
                      <Pencil className="h-4 w-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remover ${t.name}`}
                      onClick={() => remove(t)}
                      className="rounded-md p-2 text-navy-100/60 hover:bg-red-500/10 hover:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {form && (
        <div className="space-y-4 rounded-xl border border-white/10 bg-white/5 p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="template-nome">
                Nome
              </label>
              <input
                id="template-nome"
                className={inputCls}
                value={form.name}
                maxLength={120}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Ex.: Integração / Automação"
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="template-complexidade">
                Complexidade sugerida
              </label>
              <select
                id="template-complexidade"
                className={inputCls}
                value={form.complexity}
                onChange={(e) =>
                  setForm({
                    ...form,
                    complexity: e.target.value as ProjectComplexity | "",
                  })
                }
              >
                <option value="">Não informada</option>
                {PROJECT_COMPLEXITY_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {PROJECT_COMPLEXITY_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={labelCls} htmlFor="template-descricao">
              Descrição
            </label>
            <textarea
              id="template-descricao"
              className={`${inputCls} min-h-[70px]`}
              value={form.description}
              maxLength={2000}
              onChange={(e) =>
                setForm({ ...form, description: e.target.value })
              }
            />
          </div>

          <div className="flex flex-wrap gap-4 text-sm text-navy-100/80">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-emerald-500"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
              />
              Ativo
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-emerald-500"
                checked={form.isDefault}
                onChange={(e) =>
                  setForm({ ...form, isDefault: e.target.checked })
                }
              />
              Modelo padrão do espaço
            </label>
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold text-white">
              Tarefas por etapa
            </h3>
            <ModeloTarefas
              tasks={form.tasks}
              onChange={(tasks) => setForm({ ...form, tasks })}
              maxMinutes={maxMinutes ?? 0}
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setForm(null);
                setError(null);
              }}
              className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={save}
              disabled={!canSave}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar modelo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
