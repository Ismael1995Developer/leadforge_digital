"use client";

/**
 * Prévia e revisão das tarefas do novo projeto (C2.2).
 *
 * O modelo SUGERE: aqui o usuário muda título, estimativa e obrigatoriedade,
 * remove e adiciona itens antes de criar. Isso altera só o projeto que vai
 * nascer — o modelo original fica intacto (quem edita modelo é
 * Configurações → Projetos → Modelos).
 *
 * Horas viajam sempre em MINUTOS; o campo em horas é só entrada.
 */

import { Plus, Trash2 } from "lucide-react";
import type { ProjectPlanStageCode } from "@prisma/client";
import { PROJECT_PLAN_STAGE_TEMPLATE } from "@/lib/planejamentos/stages";
import {
  templatePreview,
  type TemplateTaskInput,
} from "@/lib/planejamentos/templates";
import { formatMinutes } from "@/lib/tickets/triage";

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
  tasks: TemplateTaskInput[];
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
        somam as tarefas.
      </p>
    </section>
  );
}

export function NovoProjetoTarefas({
  tasks,
  onChange,
}: {
  tasks: TemplateTaskInput[];
  onChange: (tasks: TemplateTaskInput[]) => void;
}) {
  function update(index: number, patch: Partial<TemplateTaskInput>) {
    onChange(tasks.map((t, i) => (i === index ? { ...t, ...patch } : t)));
  }

  function add(stageCode: ProjectPlanStageCode) {
    onChange([
      ...tasks,
      {
        stageCode,
        title: "",
        description: null,
        estimatedMinutes: 0,
        requiredForStageCompletion: true,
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
                {indexes.map(({ t, i }) => (
                  <li
                    key={`${stage.code}-${i}`}
                    className="grid gap-2 rounded-lg border border-white/5 bg-navy-950/40 p-2 sm:grid-cols-[minmax(0,1fr)_6rem_auto_auto] sm:items-center"
                  >
                    <input
                      aria-label={`Título da tarefa ${i + 1} de ${stage.label}`}
                      className={inputCls}
                      value={t.title}
                      maxLength={200}
                      placeholder="Ex.: Criar integração"
                      onChange={(e) => update(i, { title: e.target.value })}
                    />
                    <input
                      aria-label={`Horas da tarefa ${i + 1} de ${stage.label}`}
                      className={inputCls}
                      type="number"
                      min={0}
                      step={0.25}
                      value={hoursValue(t.estimatedMinutes)}
                      placeholder="h"
                      onChange={(e) =>
                        update(i, {
                          estimatedMinutes: Math.max(
                            0,
                            Math.round(Number(e.target.value || 0) * 60),
                          ),
                        })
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
                    <button
                      type="button"
                      aria-label={`Remover ${t.title || "tarefa"}`}
                      onClick={() => onChange(tasks.filter((_, j) => j !== i))}
                      className="justify-self-end rounded-md p-1 text-navy-100/50 hover:bg-red-500/10 hover:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
