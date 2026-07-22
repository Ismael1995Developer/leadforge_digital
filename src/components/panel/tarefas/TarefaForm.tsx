"use client";

import { useEffect, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import {
  Clock,
  Lock,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  UserRound,
  X,
  GripVertical,
} from "lucide-react";
import { APPROVAL_TYPE_LABELS } from "@/lib/tarefas/types";
import { createTaskSchema } from "@/lib/tarefas/validation";
import { useTaskTimer } from "@/lib/tarefas/timer-context";
import { fmtClock } from "@/lib/tarefas/time";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  EXECUTORS,
  EXECUTOR_LABELS,
  type TaskStatus,
  type Priority,
  type TaskDTO,
  type ChecklistItem,
  type Executor,
} from "@/lib/tarefas/types";
import { EXECUTOR_META } from "./executors";
import type { KanbanColumn } from "@/lib/spaces/config";

interface ClientOption {
  id: string;
  companyName: string;
}

interface TeamMember {
  id: string;
  name: string;
}

interface FormValues {
  title: string;
  description: string;
  clientId: string;
  assigneeId: string;
  status: TaskStatus;
  priority: Priority;
  dueDate: string;
  nextAction: string;
  nextActionAt: string;
  estimatedH: string;
  estimatedM: string;
}

function dtoToForm(t: TaskDTO): FormValues {
  const em = t.estimatedMinutes ?? 0;
  return {
    title: t.title,
    description: t.description ?? "",
    clientId: t.clientId ?? "",
    assigneeId: t.assigneeId ?? "",
    status: t.status,
    priority: t.priority,
    dueDate: t.dueDate ? t.dueDate.slice(0, 10) : "",
    nextAction: t.nextAction ?? "",
    nextActionAt: t.nextActionAt ? t.nextActionAt.slice(0, 10) : "",
    estimatedH: em > 0 ? String(Math.floor(em / 60)) : "",
    estimatedM: em > 0 ? String(em % 60) : "",
  };
}

const EMPTY: FormValues = {
  title: "",
  description: "",
  clientId: "",
  assigneeId: "",
  status: "BACKLOG",
  priority: "MEDIUM",
  dueDate: "",
  nextAction: "",
  nextActionAt: "",
  estimatedH: "",
  estimatedM: "",
};

interface TarefaFormProps {
  initial?: TaskDTO;
  defaultStatus?: TaskStatus;
  statusOptions: KanbanColumn[];
  showClients?: boolean;
  showAssignee?: boolean;
  /** Usuário logado — vira o responsável padrão ao criar (ex.: MyFamily, onde
   *  o responsável é sempre quem está operando). */
  currentUserId?: string;
  onSuccess: (task: TaskDTO) => void;
  onCancel: () => void;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";
const smallInputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none";

export function TarefaForm({
  initial,
  defaultStatus,
  statusOptions,
  showClients = true,
  showAssignee = false,
  currentUserId,
  onSuccess,
  onCancel,
}: TarefaFormProps) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [checklist, setChecklist] = useState<ChecklistItem[]>(
    initial?.checklist ?? [],
  );
  const [newItem, setNewItem] = useState("");

  const timer = useTaskTimer();
  const [executor, setExecutor] = useState<Executor>("HUMAN");
  const running = Boolean(initial?.id) && timer.isRunning(initial!.id);
  const runningExecutor = initial?.id ? timer.executorOf(initial.id) : null;
  const liveTotal = initial?.id ? timer.totalOf(initial.id) : undefined;
  const displaySeconds =
    running && initial?.id
      ? timer.secondsOf(initial.id)
      : (liveTotal ?? initial?.trackedSeconds ?? 0);

  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial
      ? dtoToForm(initial)
      : {
          ...EMPTY,
          status: defaultStatus ?? statusOptions[0]?.status ?? "BACKLOG",
        },
  });

  useEffect(() => {
    if (!showClients) return;
    fetch("/api/painel/clientes?page=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.clients) {
          setClients(
            j.clients.map((c: { id: string; companyName: string }) => ({
              id: c.id,
              companyName: c.companyName,
            })),
          );
        }
      })
      .catch(() => {});
  }, [showClients]);

  useEffect(() => {
    if (!showAssignee) return;
    fetch("/api/painel/equipe")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.team) {
          const members = j.team as TeamMember[];
          setTeam(members);
          // Ao CRIAR, responsável padrão = usuário logado (ex.: MyFamily, onde
          // sempre é a própria pessoa) — desde que ainda não tenha seleção.
          if (
            !isEdit &&
            currentUserId &&
            !getValues("assigneeId") &&
            members.some((m) => m.id === currentUserId)
          ) {
            setValue("assigneeId", currentUserId);
          }
        }
      })
      .catch(() => {});
  }, [showAssignee, isEdit, currentUserId, getValues, setValue]);

  const addChecklistItem = () => {
    const text = newItem.trim();
    if (!text) return;
    setChecklist((prev) => [...prev, { text, done: false }]);
    setNewItem("");
  };

  const onSubmit = async (values: FormValues) => {
    setServerError(null);

    // Para o timer desta tarefa antes de salvar para não perder segundos.
    if (running && initial?.id) await timer.stop(initial.id);

    const estimatedMinutes =
      (parseInt(values.estimatedH || "0", 10) || 0) * 60 +
      (parseInt(values.estimatedM || "0", 10) || 0);

    const payload = {
      title: values.title,
      description: values.description,
      clientId: values.clientId,
      assigneeId: values.assigneeId,
      status: values.status,
      priority: values.priority,
      dueDate: values.dueDate,
      nextAction: values.nextAction,
      nextActionAt: values.nextActionAt,
      checklist,
      estimatedMinutes: estimatedMinutes > 0 ? estimatedMinutes : null,
    };

    const parsed = createTaskSchema.safeParse(payload);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === "string" && key in EMPTY) {
          setError(key as keyof FormValues, { message: issue.message });
        }
      }
      return;
    }

    try {
      const res = await fetch(
        isEdit ? `/api/painel/tarefas/${initial!.id}` : "/api/painel/tarefas",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar tarefa");
      onSuccess(json.task);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  const doneCount = checklist.filter((i) => i.done).length;

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="title">
          Título *
        </label>
        <input
          id="title"
          className={inputCls}
          placeholder="Ex.: Criar campanha de Dia das Mães"
          {...register("title")}
        />
        {errors.title && (
          <p className="mt-1 text-xs text-red-400">{errors.title.message}</p>
        )}
      </div>

      <div>
        <label className={labelCls} htmlFor="description">
          Descrição
        </label>
        <textarea
          id="description"
          rows={2}
          className={`${inputCls} resize-none`}
          placeholder="Detalhes da tarefa..."
          {...register("description")}
        />
      </div>

      <div
        className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${showClients && showAssignee ? "lg:grid-cols-3" : ""}`}
      >
        {showClients && (
          <div>
            <label className={labelCls} htmlFor="clientId">
              Cliente
            </label>
            <select
              id="clientId"
              className={inputCls}
              {...register("clientId")}
            >
              <option value="" className="bg-navy-950">
                Sem cliente
              </option>
              {clients.map((c) => (
                <option key={c.id} value={c.id} className="bg-navy-950">
                  {c.companyName}
                </option>
              ))}
            </select>
          </div>
        )}
        {showAssignee && (
          <div>
            <label className={labelCls} htmlFor="assigneeId">
              Responsável
            </label>
            {/* Controlado (Controller) de propósito: o responsável padrão é
                aplicado via setValue logo após o fetch da equipe, ANTES das
                <option> renderizarem. Num <select> não-controlado o valor não
                "cola" (volta pra "Sem responsável") — por isso quem criava a
                tarefa não vinha pré-selecionado e ela salvava sem responsável.
                Como controlado, o valor é reaplicado a cada render. */}
            <Controller
              control={control}
              name="assigneeId"
              render={({ field }) => (
                <select id="assigneeId" className={inputCls} {...field}>
                  <option value="" className="bg-navy-950">
                    Sem responsável
                  </option>
                  {team.map((m) => (
                    <option key={m.id} value={m.id} className="bg-navy-950">
                      {m.name}
                    </option>
                  ))}
                </select>
              )}
            />
          </div>
        )}
        <div>
          <label className={labelCls} htmlFor="priority">
            Prioridade
          </label>
          <select id="priority" className={inputCls} {...register("priority")}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p} className="bg-navy-950">
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Gerada pela ativação automática (§17-19) — função/dependência/SLA/
          aprovação vêm do modelo de execução do serviço; só leitura aqui,
          gerenciados em Configurações → Modelo de execução por serviço. */}
      {isEdit &&
        (initial?.teamRoleName ||
          initial?.dependsOnTitle ||
          initial?.slaHours != null ||
          (initial?.approvalType && initial.approvalType !== "NONE")) && (
          <div className="space-y-1.5 rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-3 text-xs text-cyan-200">
            {initial?.teamRoleName && (
              <p className="flex items-center gap-1.5">
                <UserRound className="h-3.5 w-3.5" />
                Função responsável: <strong>{initial.teamRoleName}</strong>
                {initial.teamRoleCurrentUserName &&
                  ` (${initial.teamRoleCurrentUserName})`}
              </p>
            )}
            {initial?.dependsOnTitle && (
              <p className="flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" />
                Depende de: <strong>{initial.dependsOnTitle}</strong>
                {initial.blockedByDependency
                  ? " — ainda não concluída"
                  : " — concluída"}
              </p>
            )}
            {initial?.slaHours != null && (
              <p className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                SLA: {initial.slaHours}h
              </p>
            )}
            {initial?.approvalType && initial.approvalType !== "NONE" && (
              <p className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" />
                {APPROVAL_TYPE_LABELS[initial.approvalType]}
              </p>
            )}
          </div>
        )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="status">
            Status
          </label>
          <select id="status" className={inputCls} {...register("status")}>
            {statusOptions.map((col) => (
              <option
                key={col.status}
                value={col.status}
                className="bg-navy-950"
              >
                {col.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="dueDate">
            Prazo
          </label>
          <input
            id="dueDate"
            type="date"
            className={inputCls}
            {...register("dueDate")}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="nextAction">
            Próxima ação
          </label>
          <input
            id="nextAction"
            className={inputCls}
            placeholder="Ex.: enviar proposta"
            {...register("nextAction")}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="nextActionAt">
            Quando
          </label>
          <input
            id="nextActionAt"
            type="date"
            className={inputCls}
            {...register("nextActionAt")}
          />
        </div>
      </div>

      {/* Tempo estimado + Cronômetro */}
      <div className="rounded-xl border border-white/8 bg-navy-950/30 p-3">
        <div className="mb-3 flex items-center gap-2">
          <Clock className="h-3.5 w-3.5 text-navy-100/40" />
          <span className="text-xs font-medium text-navy-100/60">
            Controle de tempo
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {/* Tempo estimado */}
          <div>
            <label className={labelCls}>Tempo estimado</label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type="number"
                  min="0"
                  max="999"
                  placeholder="0"
                  className={smallInputCls}
                  {...register("estimatedH")}
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-navy-100/30">
                  h
                </span>
              </div>
              <span className="text-navy-100/30">:</span>
              <div className="relative flex-1">
                <input
                  type="number"
                  min="0"
                  max="59"
                  placeholder="00"
                  className={smallInputCls}
                  {...register("estimatedM")}
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-navy-100/30">
                  min
                </span>
              </div>
            </div>
          </div>

          {/* Cronômetro */}
          <div>
            <label className={labelCls}>Tempo executado</label>
            {isEdit ? (
              <div className="flex items-center gap-2">
                <div
                  className={`flex flex-1 items-center justify-center rounded-lg border px-3 py-2 font-mono text-sm tabular-nums transition-colors ${
                    running
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-white/10 bg-navy-950/60 text-white"
                  }`}
                >
                  {fmtClock(displaySeconds)}
                </div>
                <button
                  type="button"
                  onClick={
                    running
                      ? () => void timer.stop(initial!.id)
                      : () =>
                          timer.start(
                            initial!.id,
                            initial!.trackedSeconds,
                            executor,
                            initial!.title,
                          )
                  }
                  className={`shrink-0 rounded-lg border px-3 py-2 transition-colors ${
                    running
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                      : "border-white/10 text-navy-100/60 hover:bg-white/5 hover:text-white"
                  }`}
                  title={running ? "Parar cronômetro" : "Iniciar cronômetro"}
                >
                  {running ? (
                    <Pause className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4" />
                  )}
                </button>
              </div>
            ) : (
              <p className="rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/30">
                Disponível após salvar a tarefa
              </p>
            )}
          </div>
        </div>

        {/* Executor — quem está executando esta atividade (permite vários
            cronômetros simultâneos: você, IA, sistema ou monitoramento). */}
        {isEdit && (
          <div className="mt-3">
            <label className={labelCls}>Quem está executando</label>
            {running && runningExecutor ? (
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${EXECUTOR_META[runningExecutor].chip}`}
                >
                  {(() => {
                    const Icon = EXECUTOR_META[runningExecutor].icon;
                    return <Icon className="h-3.5 w-3.5" />;
                  })()}
                  {EXECUTOR_META[runningExecutor].label}
                </span>
                <span className="text-[11px] text-navy-100/40">
                  em andamento — pare para trocar
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {EXECUTORS.map((ex) => {
                  const m = EXECUTOR_META[ex];
                  const Icon = m.icon;
                  const active = executor === ex;
                  return (
                    <button
                      key={ex}
                      type="button"
                      onClick={() => setExecutor(ex)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? `border-transparent ${m.chip}`
                          : "border-white/10 text-navy-100/60 hover:bg-white/5 hover:text-white"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {EXECUTOR_LABELS[ex]}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Checklist */}
      <div>
        <label className={labelCls}>
          Checklist{" "}
          {checklist.length > 0 && (
            <span className="text-navy-100/40">
              ({doneCount}/{checklist.length})
            </span>
          )}
        </label>
        <div className="space-y-2">
          {checklist.map((item, i) => (
            <div
              key={i}
              className="flex items-center gap-2 rounded-lg border border-white/10 bg-navy-950/40 px-2 py-1.5"
            >
              <GripVertical className="h-3.5 w-3.5 shrink-0 text-navy-100/20" />
              <input
                type="checkbox"
                checked={item.done}
                onChange={() =>
                  setChecklist((prev) =>
                    prev.map((it, idx) =>
                      idx === i ? { ...it, done: !it.done } : it,
                    ),
                  )
                }
                className="h-4 w-4 accent-orange-500"
              />
              <span
                className={`flex-1 text-sm ${item.done ? "text-navy-100/40 line-through" : "text-white"}`}
              >
                {item.text}
              </span>
              <button
                type="button"
                onClick={() =>
                  setChecklist((prev) => prev.filter((_, idx) => idx !== i))
                }
                className="text-navy-100/30 hover:text-red-400"
                aria-label="Remover item"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <input
              value={newItem}
              onChange={(e) => setNewItem(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addChecklistItem();
                }
              }}
              placeholder="Adicionar item..."
              className={inputCls}
            />
            <button
              type="button"
              onClick={addChecklistItem}
              className="shrink-0 rounded-lg border border-white/10 px-3 text-navy-100/70 hover:bg-white/5 hover:text-white"
              aria-label="Adicionar item"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {serverError && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {serverError}
        </p>
      )}

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {isSubmitting ? "Salvando..." : isEdit ? "Salvar" : "Criar tarefa"}
        </button>
      </div>
    </form>
  );
}
