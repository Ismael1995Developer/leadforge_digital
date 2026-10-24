"use client";

/**
 * Prévia e revisão das tarefas do novo projeto (C2.2).
 *
 * O modelo SUGERE: o tempo de cada tarefa sai da tabela do modelo na
 * complexidade escolhida. Aqui o usuário muda título, complexidade da tarefa,
 * estimativa e obrigatoriedade, remove e adiciona itens antes de criar — e
 * tempo digitado à mão vence qualquer sugestão posterior.
 *
 * Isso altera só o projeto que vai nascer; o modelo original fica intacto
 * (quem edita modelo é Configurações → Projetos → Modelos).
 *
 * Horas viajam sempre em MINUTOS; o campo em horas é só entrada.
 */

import { Plus, RotateCcw, Trash2 } from "lucide-react";
import type { ProjectPlanStageCode } from "@prisma/client";
import {
  PROJECT_COMPLEXITY_LABELS,
  PROJECT_COMPLEXITY_OPTIONS,
  type ProjectComplexity,
} from "@backend/lib/planejamentos/complexity";
import { PROJECT_PLAN_STAGE_TEMPLATE } from "@backend/lib/planejamentos/stages";
import {
  applyManualEstimate,
  applyTaskComplexity,
  resetToSuggestion,
  templatePreview,
  type ProjectTaskDraft,
} from "@backend/lib/planejamentos/templates";
import { formatMinutes } from "@backend/lib/tickets/triage";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none";

function hoursValue(minutes: number): string {
  if (!minutes) return "";
  return String(Number((minutes / 60).toFixed(2)));
}

export function NovoProjetoPreview({
  tasks,
  planningMinutes,
  betaReserveMinutes,
}: {
  tasks: ProjectTaskDraft[];
  planningMinutes: number;
  betaReserveMinutes: number;
}) {
  const preview = templatePreview({
    tasks,
    planningMinutes,
    betaReserveMinutes,
  });
  const rows = preview.rows.filter((r) => r.minutes > 0 || r.taskCount > 0);

  return (
    <section
      aria-label="Prévia do projeto"
      className="rounded-lg border border-white/10 bg-white/5 p-3"
    >
      <dl className="space-y-1 text-sm">
        {rows.map((r) => (
          <div
            key={r.code}
            className="flex items-baseline justify-between gap-3"
          >
            <dt className="text-navy-100/60">
              {r.label}
              {r.taskCount > 0 && (
                <span className="ml-1 text-[11px] text-navy-100/40">
                  {r.taskCount} tarefa(s)
                </span>
              )}
              {!r.countsInTotal && (
                <span className="ml-1 text-[11px] text-navy-100/40">
                  (janela, não soma)
                </span>
              )}
            </dt>
            <dd className="font-medium text-white">
              {formatMinutes(r.minutes)}
            </dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3 border-t border-white/10 pt-1">
          <dt className="text-navy-100/80">Total estimado</dt>
          <dd className="font-bold text-white">
            {formatMinutes(preview.totalMinutes)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-navy-100/60">Tarefas</dt>
          <dd className="font-medium text-white">{preview.taskCount}</dd>
        </div>
      </dl>
      <p className="mt-2 text-[11px] text-navy-100/40">
        Planejamento e Beta usam as horas escolhidas acima; as demais etapas
        somam as tarefas. Garantia é janela de atendimento, não esforço.
      </p>
    </section>
  );
}

export function NovoProjetoTarefas({
  tasks,
  onChange,
  projectComplexity,
  maxMinutes,
}: {
  tasks: ProjectTaskDraft[];
  onChange: (tasks: ProjectTaskDraft[]) => void;
  /** Complexidade do projeto — é dela que sai a sugestão por padrão. */
  projectComplexity: ProjectComplexity | null;
  /** Teto configurado por tarefa (minutos), só para avisar antes de enviar. */
  maxMinutes: number;
}) {
  function update(index: number, patch: Partial<ProjectTaskDraft>) {
    onChange(tasks.map((t, i) => (i === index ? { ...t, ...patch } : t)));
  }

  function add(stageCode: ProjectPlanStageCode) {
    onChange([
      ...tasks,
      {
        stageCode,
        title: "",
        description: null,
        estimatedMinutes: 60,
        requiredForStageCompletion: true,
        complexity: null,
        // Tarefa acrescentada à mão não tem tabela de onde resugerir.
        estimates: null,
        manualEstimate: true,
      },
    ]);
  }

  return (
    <div className="space-y-3">
      {PROJECT_PLAN_STAGE_TEMPLATE.map((stage) => {
        const indexes = tasks
          .map((t, i) => ({ t, i }))
          .filter(({ t }) => t.stageCode === stage.code);
        return (
          <section
            key={stage.code}
            aria-label={stage.label}
            className="space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-navy-100/50">
                {stage.label}
                <span className="ml-2 text-navy-100/30">{indexes.length}</span>
              </h4>
              <button
                type="button"
                onClick={() => add(stage.code)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-navy-100/60 hover:bg-white/5 hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                Adicionar
              </button>
            </div>
            {indexes.length === 0 ? (
              <p className="rounded-lg border border-dashed border-white/10 px-2 py-1.5 text-[11px] text-navy-100/40">
                Sem tarefas nesta etapa.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {indexes.map(({ t, i }, n) => {
                  const acima = t.estimatedMinutes > maxMinutes;
                  const zerada = t.estimatedMinutes < 1;
                  return (
                    <li
                      key={`${stage.code}-${i}`}
                      className="grid gap-2 rounded-lg border border-white/5 bg-navy-950/40 p-2 sm:grid-cols-[minmax(0,1fr)_8rem_6rem_auto_auto] sm:items-center"
                    >
                      <input
                        aria-label={`Título da tarefa ${n + 1} de ${stage.label}`}
                        className={inputCls}
                        value={t.title}
                        maxLength={200}
                        placeholder="Ex.: Criar integração"
                        onChange={(e) => update(i, { title: e.target.value })}
                      />
                      <select
                        aria-label={`Complexidade da tarefa ${n + 1} de ${stage.label}`}
                        className={inputCls}
                        value={t.complexity ?? ""}
                        disabled={!t.estimates}
                        onChange={(e) =>
                          onChange(
                            applyTaskComplexity(
                              tasks,
                              i,
                              (e.target.value ||
                                null) as ProjectComplexity | null,
                              projectComplexity,
                            ),
                          )
                        }
                      >
                        <option value="">Do projeto</option>
                        {PROJECT_COMPLEXITY_OPTIONS.map((c) => (
                          <option key={c} value={c}>
                            {PROJECT_COMPLEXITY_LABELS[c]}
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label={`Horas da tarefa ${n + 1} de ${stage.label}`}
                        className={inputCls}
                        type="number"
                        min={0}
                        step={0.25}
                        value={hoursValue(t.estimatedMinutes)}
                        placeholder="h"
                        onChange={(e) =>
                          onChange(
                            applyManualEstimate(
                              tasks,
                              i,
                              Math.max(
                                0,
                                Math.round(Number(e.target.value || 0) * 60),
                              ),
                            ),
                          )
                        }
                      />
                      <label className="inline-flex items-center gap-1.5 text-xs text-navy-100/60">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 accent-amber-500"
                          checked={t.requiredForStageCompletion}
                          onChange={(e) =>
                            update(i, {
                              requiredForStageCompletion: e.target.checked,
                            })
                          }
                        />
                        Obrigatória
                      </label>
                      <div className="flex items-center justify-end gap-1">
                        {t.manualEstimate && t.estimates && (
                          <button
                            type="button"
                            aria-label={`Voltar ${t.title || "a tarefa"} para o tempo sugerido`}
                            title="Voltar ao tempo sugerido pelo modelo"
                            onClick={() =>
                              onChange(
                                resetToSuggestion(tasks, i, projectComplexity),
                              )
                            }
                            className="rounded-md p-1 text-navy-100/50 hover:bg-white/5 hover:text-white"
                          >
                            <RotateCcw className="h-4 w-4" aria-hidden />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Remover ${t.title || "tarefa"}`}
                          onClick={() =>
                            onChange(tasks.filter((_, j) => j !== i))
                          }
                          className="rounded-md p-1 text-navy-100/50 hover:bg-red-500/10 hover:text-red-300"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                      {(acima || zerada) && (
                        <p className="text-[11px] text-red-300 sm:col-span-5">
                          {zerada
                            ? "Informe um tempo maior que zero."
                            : `Acima do limite de ${formatMinutes(maxMinutes)} por tarefa.`}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
