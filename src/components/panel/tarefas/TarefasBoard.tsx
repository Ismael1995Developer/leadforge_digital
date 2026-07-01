"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  closestCorners,
  useDroppable,
  type DragStartEvent,
  type DragOverEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  arrayMove,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Link from "next/link";
import { ListTodo, Plus, Trash2, Presentation } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { TarefaForm } from "./TarefaForm";
import { TarefaCard } from "./TarefaCard";
import type { TaskBoard, TaskDTO, TaskStatus } from "@/lib/tarefas/types";
import type { SpaceConfig } from "@/lib/spaces/config";

/** Card arrastável (Sortable). */
function SortableCard({
  task,
  onClick,
}: {
  task: TaskDTO;
  onClick: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
      }}
      {...attributes}
      {...listeners}
    >
      <TarefaCard task={task} onClick={onClick} />
    </div>
  );
}

/** Coluna droppable do Kanban. */
function Column({
  status,
  label,
  tasks,
  onCardClick,
}: {
  status: TaskStatus;
  label: string;
  tasks: TaskDTO[];
  onCardClick: (t: TaskDTO) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });

  return (
    <div className="flex w-72 shrink-0 flex-col">
      <div className="mb-2 flex items-center justify-between px-1">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-navy-100/50">
          {label}
        </h3>
        <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-navy-100/40">
          {tasks.length}
        </span>
      </div>
      <div
        ref={setNodeRef}
        className={`flex min-h-[120px] flex-1 flex-col gap-2 rounded-xl border border-white/5 p-2 transition-colors ${
          isOver ? "bg-white/5" : "bg-navy-950/40"
        }`}
      >
        <SortableContext
          items={tasks.map((t) => t.id)}
          strategy={verticalListSortingStrategy}
        >
          {tasks.map((t) => (
            <SortableCard key={t.id} task={t} onClick={() => onCardClick(t)} />
          ))}
        </SortableContext>
      </div>
    </div>
  );
}

export function TarefasBoard({
  space,
  currentUserId,
}: {
  space: SpaceConfig;
  currentUserId?: string;
}) {
  const columns = space.board.columns;
  const statuses = useMemo(() => columns.map((c) => c.status), [columns]);
  const labelOf = useMemo(
    () => Object.fromEntries(columns.map((c) => [c.status, c.label])),
    [columns],
  );

  const emptyBoard = useCallback(
    () =>
      Object.fromEntries(
        statuses.map((s) => [s, [] as TaskDTO[]]),
      ) as TaskBoard,
    [statuses],
  );

  const [board, setBoard] = useState<TaskBoard>(emptyBoard);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [activeTask, setActiveTask] = useState<TaskDTO | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createStatus, setCreateStatus] = useState<TaskStatus>(
    space.board.defaultStatus,
  );
  const [editing, setEditing] = useState<TaskDTO | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const fetchBoard = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch("/api/painel/tarefas");
      if (res.ok) {
        const { board: b } = await res.json();
        const next = emptyBoard();
        for (const s of statuses) next[s] = b[s] ?? [];
        setBoard(next);
      }
    } finally {
      setLoading(false);
    }
  }, [emptyBoard, statuses]);

  useEffect(() => {
    fetchBoard();
  }, [fetchBoard]);

  const findContainer = (id: string): TaskStatus | undefined => {
    if (statuses.includes(id as TaskStatus)) return id as TaskStatus;
    return statuses.find((s) => board[s].some((t) => t.id === id));
  };

  const onDragStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    const c = findContainer(id);
    if (c) setActiveTask(board[c].find((t) => t.id === id) ?? null);
  };

  const onDragOver = (e: DragOverEvent) => {
    const { active, over } = e;
    if (!over) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    const from = findContainer(activeId);
    const to = findContainer(overId);
    if (!from || !to || from === to) return;

    setBoard((prev) => {
      const fromItems = prev[from];
      const toItems = prev[to];
      const moved = fromItems.find((t) => t.id === activeId);
      if (!moved) return prev;
      let overIndex = toItems.findIndex((t) => t.id === overId);
      if (overIndex === -1) overIndex = toItems.length;
      return {
        ...prev,
        [from]: fromItems.filter((t) => t.id !== activeId),
        [to]: [
          ...toItems.slice(0, overIndex),
          moved,
          ...toItems.slice(overIndex),
        ],
      };
    });
  };

  const persistMove = async (
    id: string,
    status: TaskStatus,
    position: number,
  ) => {
    try {
      const res = await fetch(`/api/painel/tarefas/${id}/mover`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, position }),
      });
      if (!res.ok) throw new Error();
    } catch {
      fetchBoard(); // reconcilia em caso de erro
    }
  };

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    setActiveTask(null);
    if (!over) return;
    const activeId = String(active.id);
    const to = findContainer(String(over.id));
    if (!to) return;

    const items = board[to];
    const oldIndex = items.findIndex((t) => t.id === activeId);
    let newIndex = items.findIndex((t) => t.id === String(over.id));
    if (newIndex === -1) newIndex = items.length - 1;
    if (oldIndex === -1) return;

    const reordered = arrayMove(items, oldIndex, newIndex);
    setBoard((prev) => ({ ...prev, [to]: reordered }));
    persistMove(activeId, to, newIndex < 0 ? 0 : newIndex);
  };

  const handleDelete = async (id: string) => {
    setEditing(null);
    await fetch(`/api/painel/tarefas/${id}`, { method: "DELETE" });
    fetchBoard();
  };

  return (
    <div className="flex h-[calc(100dvh-3.25rem)] flex-col p-4 sm:p-6 lg:h-screen lg:p-8">
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <ListTodo className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">{space.nav.board}</h1>
        </div>
        <div className="flex gap-2">
          {space.showMeetings && (
            <Link
              href="/dashboard/reunioes?start=1"
              className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm font-semibold text-navy-100/70 transition-colors hover:bg-white/5"
            >
              <Presentation className="h-4 w-4" />
              Reunião
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              setCreateStatus(space.board.defaultStatus);
              setShowCreate(true);
            }}
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
          >
            <Plus className="h-4 w-4" />
            Novo
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando quadro...</p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
        >
          <div className="flex flex-1 gap-4 overflow-x-auto pb-4">
            {columns.map((col) => (
              <Column
                key={col.status}
                status={col.status}
                label={labelOf[col.status]}
                tasks={board[col.status]}
                onCardClick={(t) => setEditing(t)}
              />
            ))}
          </div>
          <DragOverlay>
            {activeTask ? <TarefaCard task={activeTask} /> : null}
          </DragOverlay>
        </DndContext>
      )}

      {/* Criar */}
      {showCreate && (
        <Modal title="Novo item" onClose={() => setShowCreate(false)}>
          <TarefaForm
            defaultStatus={createStatus}
            statusOptions={columns}
            showClients={space.showClients}
            showAssignee={space.showAssignee}
            currentUserId={currentUserId}
            onCancel={() => setShowCreate(false)}
            onSuccess={() => {
              setShowCreate(false);
              fetchBoard();
            }}
          />
        </Modal>
      )}

      {/* Editar */}
      {editing && (
        <Modal title="Editar item" onClose={() => setEditing(null)}>
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => handleDelete(editing.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
          <TarefaForm
            initial={editing}
            statusOptions={columns}
            showClients={space.showClients}
            showAssignee={space.showAssignee}
            onCancel={() => setEditing(null)}
            onSuccess={() => {
              setEditing(null);
              fetchBoard();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
