"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Plus, X, GripVertical } from "lucide-react";
import { createTaskSchema } from "@/lib/tarefas/validation";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  type TaskStatus,
  type Priority,
  type TaskDTO,
  type ChecklistItem,
} from "@/lib/tarefas/types";
import type { KanbanColumn } from "@/lib/spaces/config";

interface ClientOption {
  id: string;
  companyName: string;
}

interface FormValues {
  title: string;
  description: string;
  clientId: string;
  status: TaskStatus;
  priority: Priority;
  dueDate: string;
  nextAction: string;
  nextActionAt: string;
}

function dtoToForm(t: TaskDTO): FormValues {
  return {
    title: t.title,
    description: t.description ?? "",
    clientId: t.clientId ?? "",
    status: t.status,
    priority: t.priority,
    dueDate: t.dueDate ? t.dueDate.slice(0, 10) : "",
    nextAction: t.nextAction ?? "",
    nextActionAt: t.nextActionAt ? t.nextActionAt.slice(0, 10) : "",
  };
}

const EMPTY: FormValues = {
  title: "",
  description: "",
  clientId: "",
  status: "BACKLOG",
  priority: "MEDIUM",
  dueDate: "",
  nextAction: "",
  nextActionAt: "",
};

interface TarefaFormProps {
  initial?: TaskDTO;
  defaultStatus?: TaskStatus;
  /** Colunas/status disponíveis no espaço ativo (para o seletor de status). */
  statusOptions: KanbanColumn[];
  /** Exibe o vínculo com cliente (espaços internos não têm clientes). */
  showClients?: boolean;
  onSuccess: (task: TaskDTO) => void;
  onCancel: () => void;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function TarefaForm({
  initial,
  defaultStatus,
  statusOptions,
  showClients = true,
  onSuccess,
  onCancel,
}: TarefaFormProps) {
  const isEdit = Boolean(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [checklist, setChecklist] = useState<ChecklistItem[]>(
    initial?.checklist ?? [],
  );
  const [newItem, setNewItem] = useState("");

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial
      ? dtoToForm(initial)
      : {
          ...EMPTY,
          status: defaultStatus ?? statusOptions[0]?.status ?? "BACKLOG",
        },
  });

  // Carrega clientes para o seletor de vínculo (apenas se o espaço usa clientes).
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

  const addChecklistItem = () => {
    const text = newItem.trim();
    if (!text) return;
    setChecklist((prev) => [...prev, { text, done: false }]);
    setNewItem("");
  };

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    const payload = { ...values, checklist };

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

      <div className="grid gap-4 sm:grid-cols-2">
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

      <div className="grid gap-4 sm:grid-cols-2">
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

      <div className="grid gap-4 sm:grid-cols-2">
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
