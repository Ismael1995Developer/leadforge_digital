"use client";

/**
 * Editor dos itens de um MODELO de projeto (Configurações → Projetos →
 * Modelos, Fase C2.2).
 *
 * Aqui não se decide o tempo de um projeto: monta-se a TABELA de sugestão.
 * Cada item tem um tempo padrão e, opcionalmente, um tempo por complexidade —
 * é uma tabela mesmo, sem fórmula, multiplicador ou estimativa automática.
 * Nível em branco cai no tempo padrão.
 *
 * Irmão de `NovoProjetoTarefas`, que edita as tarefas de UM projeto (lá o
 * tempo é decisão final; aqui é sugestão). Horas viajam em MINUTOS.
 */

import { Plus, Trash2 } from "lucide-react";
import type { ProjectPlanStageCode } from "@prisma/client";
import {
  PROJECT_COMPLEXITY_LABELS,
  PROJECT_COMPLEXITY_OPTIONS,
} from "@backend/lib/planejamentos/complexity";
import { PROJECT_PLAN_STAGE_TEMPLATE } from "@backend/lib/planejamentos/stages";
import {
  COMPLEXITY_ESTIMATE_FIELD,
  type TemplateItemInput,
} from "@backend/lib/planejamentos/templates";
import { formatMinutes } from "@backend/lib/tickets/triage";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none";

type TierField = Exclude<
  {
    [K in keyof TemplateItemInput]: K extends `${string}EstimatedMinutes`
      ? K
      : never;
  }[keyof TemplateItemInput],
  "estimatedMinutes" | undefined
>;

/**
 * As colunas de tempo do editor, na ordem. Espelham
 * `PROJECT_COMPLEXITY_OPTIONS`: `veryHighEstimatedMinutes` continua no banco
 * (modelo antigo não perde o valor) mas saiu do formulário junto com o nível.
 */
const TIERS: { field: TierField; label: string }[] =
  PROJECT_COMPLEXITY_OPTIONS.map((c) => ({
    field: COMPLEXITY_ESTIMATE_FIELD[c] as TierField,
    label: PROJECT_COMPLEXITY_LABELS[c],
  }));

function hoursValue(minutes: number | null | undefined): string {
  if (!minutes) return "";
  return String(Number((minutes / 60).toFixed(2)));
}

/** Campo em horas → minutos inteiros; vazio vira `null` (usa o padrão). */
function toMinutes(text: string): number | null {
  if (text.trim() === "") return null;
  const minutes = Math.round(Number(text) * 60);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
}

export function ModeloTarefas({
  tasks,
  onChange,
  maxMinutes,
}: {
  tasks: TemplateItemInput[];
  onChange: (tasks: TemplateItemInput[]) => void;
  /** Teto configurado por tarefa (minutos) — avisa antes de o servidor negar. */
  maxMinutes: number;
}) {
  function update(index: number, patch: Partial<TemplateItemInput>) {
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
        simpleEstimatedMinutes: null,
        mediumEstimatedMinutes: null,
        highEstimatedMinutes: null,
        veryHighEstimatedMinutes: null,
        requiredForStageCompletion: true,
      },
    ]);
  }

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-navy-100/40">
        O tempo padrão vale quando a complexidade escolhida no projeto não tem
        tempo próprio aqui. Limite de {formatMinutes(maxMinutes)} por tarefa.
      </p>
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
              <ul className="space-y-2">
                {indexes.map(({ t, i }, n) => {
                  const tempos = [
                    t.estimatedMinutes,
                    ...TIERS.map(({ field }) => t[field] ?? null),
                  ];
                  const acima = tempos.some((m) => (m ?? 0) > maxMinutes);
                  const semTempo = tempos.every((m) => (m ?? 0) <= 0);
                  return (
                    <li
                      key={`${stage.code}-${i}`}
                      className="space-y-2 rounded-lg border border-white/5 bg-navy-950/40 p-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          aria-label={`Título da tarefa ${n + 1} de ${stage.label}`}
                          className={`${inputCls} min-w-[12rem] flex-1`}
                          value={t.title}
                          maxLength={200}
                          placeholder="Ex.: Criar integração"
                          onChange={(e) => update(i, { title: e.target.value })}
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
                          onClick={() =>
                            onChange(tasks.filter((_, j) => j !== i))
                          }
                          className="rounded-md p-1 text-navy-100/50 hover:bg-red-500/10 hover:text-red-300"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <label className="text-[11px] text-navy-100/50">
                          Padrão (h)
                          <input
                            aria-label={`Tempo padrão da tarefa ${n + 1} de ${stage.label}`}
                            className={`${inputCls} mt-0.5`}
                            type="number"
                            min={0}
                            step={0.25}
                            value={hoursValue(t.estimatedMinutes)}
                            onChange={(e) =>
                              update(i, {
                                estimatedMinutes:
                                  toMinutes(e.target.value) ?? 0,
                              })
                            }
                          />
                        </label>
                        {TIERS.map(({ field, label }) => (
                          <label
                            key={field}
                            className="text-[11px] text-navy-100/50"
                          >
                            {label} (h)
                            <input
                              aria-label={`Tempo ${label.toLowerCase()} da tarefa ${n + 1} de ${stage.label}`}
                              className={`${inputCls} mt-0.5`}
                              type="number"
                              min={0}
                              step={0.25}
                              placeholder="padrão"
                              value={hoursValue(t[field])}
                              onChange={(e) =>
                                update(i, {
                                  [field]: toMinutes(e.target.value),
                                })
                              }
                            />
                          </label>
                        ))}
                      </div>
                      {(acima || semTempo) && (
                        <p className="text-[11px] text-red-300">
                          {semTempo
                            ? "Informe ao menos um tempo: o padrão ou o de alguma complexidade."
                            : `Algum tempo passa do limite de ${formatMinutes(maxMinutes)} por tarefa.`}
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
