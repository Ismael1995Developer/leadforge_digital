"use client";

/**
 * "Novo projeto" — manual ou a partir de um chamado (MyFamily C2).
 *
 * Só coleta INTENÇÃO: nome, objetivo, complexidade, datas, horas de
 * planejamento/reserva do Beta (presets da configuração + Personalizado) e as
 * tarefas iniciais (do modelo escolhido, revisáveis antes de criar).
 * As 7 etapas, os snapshots e a origem são criados no servidor — este
 * formulário nunca monta etapa nenhuma.
 *
 * A complexidade escolhe QUAL COLUNA da tabela do modelo vira a estimativa
 * sugerida. Trocar de complexidade recalcula só esta prévia — nada foi salvo
 * ainda — e não mexe no que o usuário já decidiu à mão.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import {
  DateShortcuts,
  PROJECT_DURATION_PRESETS,
} from "@/components/ui/DateShortcuts";
import {
  addCalendarMonths,
  addDays,
  toDateInputValue,
} from "@/lib/shared/dates";
import {
  PROJECT_COMPLEXITY_LABELS,
  PROJECT_COMPLEXITY_OPTIONS,
  PROJECT_COMPLEXITY_SUGGESTIONS,
  type ProjectComplexity,
} from "@/lib/planejamentos/complexity";
import type { ProjectCreateOptionsDTO } from "@/lib/planejamentos/workspace";
import { validatePlanningMinutes } from "@/lib/planejamentos/stages";
import { formatMinutes } from "@/lib/tickets/triage";
import { MinutePresetField } from "./MinutePresetField";
import { NovoProjetoPreview, NovoProjetoTarefas } from "./NovoProjetoTarefas";
import {
  applyProjectComplexity,
  draftsFromTemplate,
  draftsToTaskInputs,
  type ProjectTaskDraft,
  type ProjectTemplateDTO,
} from "@/lib/planejamentos/templates";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-1 focus:ring-emerald-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

type MinuteValue = {
  minutes: number | null;
  custom: boolean;
  customText: string;
};

/** Valor inicial: o default da configuração, como preset se existir. */
function initialMinutes(
  defaultMinutes: number,
  presets: number[],
): MinuteValue {
  return presets.includes(defaultMinutes)
    ? { minutes: defaultMinutes, custom: false, customText: "" }
    : {
        minutes: defaultMinutes,
        custom: true,
        customText: String(defaultMinutes / 60).replace(".", ","),
      };
}

export interface NovoProjetoInitial {
  name?: string;
  objective?: string;
  /** Projeto a partir de chamado — o servidor revalida e marca origem TICKET. */
  ticketId?: string;
  ticketCode?: string;
}

export function NovoProjetoModal({
  initial,
  onClose,
  onCreated,
}: {
  initial?: NovoProjetoInitial;
  onClose: () => void;
  onCreated: (projectPlanId: string) => void;
}) {
  const [options, setOptions] = useState<ProjectCreateOptionsDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [name, setName] = useState(initial?.name ?? "");
  // Cliente opcional (Rodada 3) — "" = projeto interno, sem cliente.
  const [clientId, setClientId] = useState("");
  const [objective, setObjective] = useState(initial?.objective ?? "");
  const [complexity, setComplexity] = useState<ProjectComplexity | "">("");
  const [startDate, setStartDate] = useState(() =>
    toDateInputValue(new Date()),
  );
  const [endDate, setEndDate] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [tasks, setTasks] = useState<ProjectTaskDraft[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [planning, setPlanning] = useState<MinuteValue | null>(null);
  const [betaReserve, setBetaReserve] = useState<MinuteValue | null>(null);
  const endDateRef = useRef<HTMLInputElement>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    fetch("/api/painel/planejamentos/opcoes")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const o: ProjectCreateOptionsDTO | undefined = j?.options;
        if (!o) {
          setLoadError("Não foi possível carregar as opções do projeto.");
          return;
        }
        setOptions(o);
        // Pré-seleciona o padrão (ou o único ativo) e já traz as tarefas dele,
        // na complexidade padrão do próprio modelo.
        const preselected = o.defaultTemplateId ?? "";
        setTemplateId(preselected);
        const template = o.templates.find((t) => t.id === preselected);
        const inicial = template?.complexity ?? null;
        if (inicial) setComplexity(inicial);
        setTasks(template ? draftsFromTemplate(template, inicial) : []);
        setPlanning(
          initialMinutes(o.planning.defaultMinutes, o.planning.presetMinutes),
        );
        setBetaReserve(
          initialMinutes(
            o.betaReserve.defaultMinutes,
            o.betaReserve.presetMinutes,
          ),
        );
      })
      .catch(() => setLoadError("Sem resposta do servidor."));
  }, []);

  useEffect(load, [load]);

  /**
   * Trocar de modelo recomeça a prévia: as tarefas do modelo novo entram na
   * complexidade em uso (ou na padrão do próprio modelo, se ainda não houver
   * uma escolhida). Revisão anterior era rascunho, não decisão salva.
   */
  function applyTemplate(id: string, list: ProjectTemplateDTO[]) {
    setTemplateId(id);
    const template = list.find((t) => t.id === id);
    const nivel = complexity || template?.complexity || null;
    if (nivel && nivel !== complexity) setComplexity(nivel);
    setTasks(template ? draftsFromTemplate(template, nivel) : []);
    setReviewing(false);
  }

  /**
   * Complexidade: escolhe a coluna de tempo do modelo e SUGERE o prazo, a
   * partir do início escolhido (mesmo preset de duração do encerramento de
   * reunião, nunca duplicado). Só a prévia muda — nada aqui foi salvo.
   */
  function applyComplexity(c: ProjectComplexity | "") {
    setComplexity(c);
    setTasks((prev) => applyProjectComplexity(prev, c || null));
    if (!c) return;
    const preset = PROJECT_COMPLEXITY_SUGGESTIONS[c].durationPreset;
    const base = new Date(`${startDate}T00:00:00`);
    const target =
      preset.months !== undefined
        ? addCalendarMonths(base, preset.months)
        : addDays(base, preset.days ?? 0);
    setEndDate(toDateInputValue(target));
  }

  const planningError =
    options && planning
      ? planning.minutes == null
        ? "Informe as horas de planejamento."
        : validatePlanningMinutes(planning.minutes, options.planning.maxMinutes)
      : null;
  const betaError =
    betaReserve && betaReserve.minutes == null
      ? "Informe a reserva do Beta."
      : null;
  const datesError =
    endDate && startDate && endDate < startDate
      ? "O prazo previsto não pode ser antes da data inicial."
      : null;
  const canSubmit =
    Boolean(options) &&
    name.trim().length >= 2 &&
    Boolean(startDate) &&
    Boolean(endDate) &&
    !datesError &&
    !planningError &&
    !betaError &&
    // Tarefa sem título ou fora do limite não vai para o backend (o Zod e o
    // service recusariam o lote inteiro).
    tasks.every(
      (t) =>
        t.title.trim().length >= 2 &&
        t.estimatedMinutes >= 1 &&
        t.estimatedMinutes <= (options?.taskEstimateMaxMinutes ?? Infinity),
    ) &&
    !saving;

  async function submit() {
    if (!canSubmit || !planning?.minutes || betaReserve?.minutes == null)
      return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/planejamentos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          clientId: clientId || undefined,
          objective: objective.trim() || undefined,
          complexity: complexity || undefined,
          startDate,
          endDate,
          planningMinutes: planning.minutes,
          betaReserveMinutes: betaReserve.minutes,
          ...(initial?.ticketId ? { ticketId: initial.ticketId } : {}),
          ...(templateId ? { templateId } : {}),
          // Tarefas REVISADAS: é isso que o projeto recebe, não o modelo.
          // A complexidade vai junto como referência do tempo escolhido.
          ...(tasks.length
            ? {
                tasks: draftsToTaskInputs(tasks).map((t) => ({
                  stageCode: t.stageCode,
                  title: t.title.trim(),
                  ...(t.description ? { description: t.description } : {}),
                  estimatedMinutes: t.estimatedMinutes,
                  requiredForStageCompletion: t.requiredForStageCompletion,
                  ...(t.complexity ? { complexity: t.complexity } : {}),
                })),
              }
            : {}),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || "Não foi possível criar o projeto.");
        return;
      }
      onCreated(json.plan.id);
    } catch {
      setError("Falha de conexão.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={
        initial?.ticketId ? "Criar projeto a partir do chamado" : "Novo projeto"
      }
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Criar projeto
          </button>
        </div>
      }
    >
      {loadError ? (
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
      ) : !options || !planning || !betaReserve ? (
        <p className="text-sm text-navy-100/40">Carregando opções…</p>
      ) : (
        <div className="space-y-4">
          {initial?.ticketId && (
            <p className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-navy-100/60">
              Origem: chamado{" "}
              <strong className="text-white">{initial.ticketCode}</strong>. O
              chamado não é vinculado automaticamente ao projeto.
            </p>
          )}

          <div>
            <label htmlFor="novo-projeto-nome" className={labelCls}>
              Nome
            </label>
            <input
              id="novo-projeto-nome"
              className={inputCls}
              value={name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Integração B2B/B2C"
            />
          </div>

          <div>
            <label htmlFor="novo-projeto-cliente" className={labelCls}>
              Cliente
            </label>
            <select
              id="novo-projeto-cliente"
              className={inputCls}
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            >
              <option value="">Projeto interno (sem cliente)</option>
              {options.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.companyName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="novo-projeto-objetivo" className={labelCls}>
              Objetivo / descrição
            </label>
            <textarea
              id="novo-projeto-objetivo"
              className={`${inputCls} min-h-[80px]`}
              value={objective}
              maxLength={4000}
              onChange={(e) => setObjective(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="novo-projeto-complexidade" className={labelCls}>
              Complexidade
            </label>
            <select
              id="novo-projeto-complexidade"
              className={inputCls}
              value={complexity}
              onChange={(e) =>
                applyComplexity(e.target.value as ProjectComplexity | "")
              }
            >
              <option value="">Não informada</option>
              {PROJECT_COMPLEXITY_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {PROJECT_COMPLEXITY_LABELS[c]} — prazo sugerido{" "}
                  {PROJECT_COMPLEXITY_SUGGESTIONS[c].durationPreset.label}
                </option>
              ))}
            </select>
            {tasks.some((t) => t.estimates) && (
              <p className="mt-1 text-[11px] text-navy-100/40">
                Define o tempo sugerido das tarefas do modelo. Tempo digitado à
                mão e tarefa com complexidade própria não mudam.
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="novo-projeto-inicio" className={labelCls}>
                Data inicial
              </label>
              <input
                id="novo-projeto-inicio"
                type="date"
                className={inputCls}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="novo-projeto-prazo" className={labelCls}>
                Prazo previsto
              </label>
              <input
                id="novo-projeto-prazo"
                ref={endDateRef}
                type="date"
                className={inputCls}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
              <div className="mt-2">
                <DateShortcuts
                  presets={PROJECT_DURATION_PRESETS}
                  baseDate={
                    startDate ? new Date(`${startDate}T00:00:00`) : undefined
                  }
                  onPick={setEndDate}
                  customInputRef={endDateRef}
                />
              </div>
              {datesError && (
                <p className="mt-1 text-[11px] text-red-300">{datesError}</p>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <MinutePresetField
              label="Planejamento"
              presetMinutes={options.planning.presetMinutes}
              value={planning}
              onChange={setPlanning}
              hint={`Limite: ${formatMinutes(options.planning.maxMinutes)}. Vira a estimativa da etapa Planejamento.`}
              error={planningError}
            />
            <MinutePresetField
              label="Reserva Beta"
              presetMinutes={options.betaReserve.presetMinutes}
              value={betaReserve}
              onChange={setBetaReserve}
              hint="Horas de correção de bugs durante a homologação."
              error={betaError}
            />
          </div>

          {options.templates.length > 0 && (
            <div>
              <label htmlFor="novo-projeto-template" className={labelCls}>
                Modelo
              </label>
              <select
                id="novo-projeto-template"
                className={inputCls}
                value={templateId}
                onChange={(e) =>
                  applyTemplate(e.target.value, options.templates)
                }
              >
                <option value="">Sem modelo (projeto vazio)</option>
                {options.templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.isDefault ? " (padrão)" : ""} — {t.taskCount} tarefa(s)
                  </option>
                ))}
              </select>
            </div>
          )}

          <NovoProjetoPreview
            tasks={tasks}
            planningMinutes={planning.minutes ?? 0}
            betaReserveMinutes={betaReserve.minutes ?? 0}
          />

          <div>
            <button
              type="button"
              onClick={() => setReviewing((v) => !v)}
              className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 hover:bg-white/5 hover:text-white"
            >
              {reviewing ? "Ocultar tarefas" : "Revisar tarefas"}
            </button>
            {reviewing && (
              <div className="mt-3">
                <p className="mb-2 text-[11px] text-navy-100/40">
                  Alterações aqui valem só para este projeto — o modelo não
                  muda.
                </p>
                <NovoProjetoTarefas
                  tasks={tasks}
                  onChange={setTasks}
                  projectComplexity={complexity || null}
                  maxMinutes={options.taskEstimateMaxMinutes}
                />
              </div>
            )}
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
