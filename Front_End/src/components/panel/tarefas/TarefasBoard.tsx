"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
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
import {
  ListTodo,
  Plus,
  Trash2,
  Presentation,
  ChevronLeft,
  ChevronRight,
  Inbox,
  History,
  Lock,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { TarefaForm } from "./TarefaForm";
import { TarefaCard } from "./TarefaCard";
import { TarefasToolbar } from "./TarefasToolbar";
import { ChecklistTemplateManager } from "./ChecklistTemplateManager";
import { MeetingRoomModal } from "@frontend/components/panel/reunioes/MeetingRoomModal";
import type {
  MeetingDTO,
  MeetingTemplateDTO,
} from "@backend/lib/reunioes/types";
import {
  applyTaskFilters,
  countActiveFilters,
  decodeBoardStateFromParams,
  encodeBoardStateToParams,
  isCompletedOlderThan,
  sortTasks,
} from "@backend/lib/tarefas/board-filters";
import { taskMatchesQuery } from "@backend/lib/tarefas/search";
import {
  type TaskBoard,
  type TaskBoardFilters,
  type TaskDTO,
  type TaskSortKey,
  type TaskStatus,
} from "@backend/lib/tarefas/types";
import type { SpaceConfig, SpaceId } from "@backend/lib/spaces/config";
import { useEquipe } from "@frontend/components/panel/shared/panel-queries";
import { optimisticAction } from "@frontend/components/panel/shared/optimistic";

const HIDE_OLD_DONE_DAYS = 30;

/** Card arrastável (Sortable). Desabilitado quando a ordenação/filtro/busca
 *  está ativa — nesse modo a posição exibida não é a posição real salva. */
function SortableCard({
  task,
  spaceId,
  tagColors,
  disabled,
  onClick,
}: {
  task: TaskDTO;
  spaceId: SpaceId;
  tagColors: Record<string, string>;
  disabled: boolean;
  onClick: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, disabled });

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
      <TarefaCard
        task={task}
        spaceId={spaceId}
        tagColors={tagColors}
        onClick={onClick}
      />
    </div>
  );
}

/** Coluna droppable do Kanban — colapsável, com rolagem própria. */
function Column({
  status,
  label,
  tasks,
  spaceId,
  tagColors,
  totalRaw,
  dndDisabled,
  collapsed,
  onToggleCollapse,
  onCardClick,
  isDoneColumn,
  hideOld,
  onToggleHideOld,
  hiddenOldCount,
  olderCount,
  onShowOlder,
}: {
  status: TaskStatus;
  label: string;
  tasks: TaskDTO[];
  spaceId: SpaceId;
  tagColors: Record<string, string>;
  totalRaw: number;
  dndDisabled: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onCardClick: (t: TaskDTO) => void;
  isDoneColumn: boolean;
  hideOld: boolean;
  onToggleHideOld: () => void;
  hiddenOldCount: number;
  /** Concluídas/canceladas há mais de 30 dias que não vieram (Feature-045.5B). */
  olderCount: number;
  onShowOlder: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: status,
    disabled: dndDisabled,
  });

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onToggleCollapse}
        title={`Expandir "${label}"`}
        className="flex w-10 shrink-0 flex-col items-center gap-3 rounded-xl border border-white/5 bg-navy-950/40 py-3 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
      >
        <ChevronRight className="h-4 w-4" />
        <span
          className="text-xs font-semibold uppercase tracking-wider"
          style={{ writingMode: "vertical-rl" }}
        >
          {label}
        </span>
        <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px]">
          {tasks.length}
        </span>
      </button>
    );
  }

  return (
    <div className="flex w-72 min-h-0 shrink-0 flex-col">
      <div className="mb-2 flex items-center justify-between px-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Recolher coluna"
            className="rounded p-0.5 text-navy-100/30 hover:bg-white/5 hover:text-white"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-navy-100/50">
            {label}
          </h3>
        </div>
        <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-navy-100/40">
          {tasks.length}
        </span>
      </div>

      {isDoneColumn && (hideOld || hiddenOldCount > 0) && (
        <button
          type="button"
          onClick={onToggleHideOld}
          className="mb-2 inline-flex items-center gap-1.5 self-start rounded-full border border-white/10 px-2 py-1 text-[10px] font-medium text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
        >
          <History className="h-3 w-3" />
          {hideOld
            ? `${hiddenOldCount} concluída(s) há +${HIDE_OLD_DONE_DAYS}d ocultas — mostrar`
            : `Ocultar concluídas há +${HIDE_OLD_DONE_DAYS}d`}
        </button>
      )}

      <div
        ref={setNodeRef}
        className={`flex min-h-[120px] flex-1 flex-col gap-2 overflow-y-auto rounded-xl border border-white/5 p-2 transition-colors ${
          isOver ? "bg-white/5" : "bg-navy-950/40"
        }`}
      >
        <SortableContext
          items={tasks.map((t) => t.id)}
          strategy={verticalListSortingStrategy}
        >
          {tasks.map((t) => (
            <SortableCard
              key={t.id}
              task={t}
              spaceId={spaceId}
              tagColors={tagColors}
              disabled={dndDisabled}
              onClick={() => onCardClick(t)}
            />
          ))}
        </SortableContext>

        {olderCount > 0 ? (
          <button
            type="button"
            onClick={onShowOlder}
            className="rounded-lg border border-white/10 px-2 py-1.5 text-xs text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
          >
            Mostrar mais antigas ({olderCount})
          </button>
        ) : null}

        {tasks.length === 0 && olderCount === 0 && (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-8 text-center">
            <Inbox className="h-5 w-5 text-navy-100/15" />
            <p className="text-[11px] text-navy-100/30">
              {totalRaw === 0
                ? "Nenhuma tarefa aqui"
                : "Nada com esses filtros"}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 gap-4 overflow-x-auto pb-4">
      {[0, 1, 2, 3].map((col) => (
        <div key={col} className="flex w-72 shrink-0 flex-col gap-2">
          <div className="h-4 w-24 animate-pulse rounded bg-white/5" />
          <div className="flex flex-1 flex-col gap-2 rounded-xl border border-white/5 bg-navy-950/40 p-2">
            {[0, 1, 2].map((card) => (
              <div
                key={card}
                className="h-24 animate-pulse rounded-lg border border-white/5 bg-white/5"
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function TarefasBoard({
  space,
  currentUserId,
  currentUserName,
  isAdmin = false,
}: {
  space: SpaceConfig;
  currentUserId?: string;
  currentUserName?: string;
  isAdmin?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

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
  const [tagColors, setTagColors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [activeTask, setActiveTask] = useState<TaskDTO | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createStatus, setCreateStatus] = useState<TaskStatus>(
    space.board.defaultStatus,
  );
  const [editing, setEditing] = useState<TaskDTO | null>(null);
  // Sala da Meeting de Kickoff (PR11, correção pós-#294 item 14) — vive
  // AQUI, não dentro do TarefaForm: o próprio `onSuccess` do form (Task
  // concluída) fecha o modal de edição e desmonta o form, mas a sala da
  // Meeting precisa continuar aberta/rodando independente disso.
  const [kickoffMeeting, setKickoffMeeting] = useState<{
    meeting: MeetingDTO;
    template: MeetingTemplateDTO | undefined;
  } | null>(null);
  const { team } = useEquipe({ enabled: Boolean(space.showAssignee) });
  const [showTemplateManager, setShowTemplateManager] = useState(false);

  // ---- Busca, filtros e ordenação — refletidos na URL (?q, ?sort, ?status…) ----
  const initialUrlState = useMemo(
    () => decodeBoardStateFromParams(searchParams),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [query, setQuery] = useState(initialUrlState.q);
  // Feature-045.5B: colunas finais vêm só com os últimos 30 dias; "Mostrar
  // mais antigas" ou uma busca pedem o quadro inteiro (a busca roda aqui, no
  // navegador, sobre mais campos que o servidor).
  const [showAllClosed, setShowAllClosed] = useState(false);
  const [closedTotals, setClosedTotals] = useState<
    Partial<Record<TaskStatus, number>>
  >({});
  const wantsAllClosed = showAllClosed || query.trim() !== "";
  const [filters, setFilters] = useState<TaskBoardFilters>(
    initialUrlState.filters,
  );
  const [sort, setSort] = useState<TaskSortKey>(initialUrlState.sort);

  useEffect(() => {
    const next = encodeBoardStateToParams(searchParams, {
      q: query,
      sort,
      filters,
    });
    const nextStr = next.toString();
    if (nextStr !== searchParams.toString()) {
      router.replace(nextStr ? `${pathname}?${nextStr}` : pathname, {
        scroll: false,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, sort, filters, pathname]);

  // ---- Colunas recolhidas — preferência local por espaço (não é dado do negócio). ----
  const collapseStorageKey = `lf_tarefas_collapsed_${space.id}`;
  const [collapsed, setCollapsed] = useState<Set<TaskStatus>>(new Set());
  useEffect(() => {
    try {
      const raw = localStorage.getItem(collapseStorageKey);
      if (raw) setCollapsed(new Set(JSON.parse(raw) as TaskStatus[]));
    } catch {
      // localStorage indisponível (modo privado etc.) — segue sem persistir.
    }
  }, [collapseStorageKey]);
  const toggleCollapse = (status: TaskStatus) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      try {
        localStorage.setItem(collapseStorageKey, JSON.stringify([...next]));
      } catch {
        // ignora
      }
      return next;
    });
  };

  // ---- Ocultar concluídas antigas (por coluna "concluído" do espaço). ----
  const [hideOldDone, setHideOldDone] = useState<Set<TaskStatus>>(new Set());
  const toggleHideOldDone = (status: TaskStatus) => {
    setHideOldDone((prev) => {
      const next = new Set(prev);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const fetchBoard = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      // Sem parâmetros de busca/filtro: as colunas abertas inteiras já
      // precisam estar no navegador para o drag-and-drop — busca/filtro/
      // ordenação são aplicados aqui (ver lib/tarefas/board-filters).
      const res = await fetch(
        wantsAllClosed
          ? "/api/painel/tarefas?closedAll=1"
          : "/api/painel/tarefas",
      );
      if (res.ok) {
        const { board: b, tagCatalog, closedTotals: totals } = await res.json();
        setClosedTotals(wantsAllClosed ? {} : (totals ?? {}));
        const next = emptyBoard();
        for (const s of statuses) next[s] = b[s] ?? [];
        setBoard(next);
        setTagColors(
          Object.fromEntries(
            (tagCatalog ?? []).map((t: { name: string; color: string }) => [
              t.name,
              t.color,
            ]),
          ),
        );
      }
    } finally {
      setLoading(false);
    }
  }, [emptyBoard, statuses, wantsAllClosed]);

  useEffect(() => {
    fetchBoard();
  }, [fetchBoard]);

  // ---- Deep-link: abrir uma tarefa específica ao carregar (?taskId=...) —
  // usado pelo botão "Abrir tarefa" do chamado vinculado (Tickets). Captura
  // só o valor INICIAL (lazy state): o efeito de sync de URL acima preserva
  // params desconhecidos (encodeBoardStateToParams clona o que já existe),
  // então `taskId` some da URL só quando ESTE efeito remove explicitamente,
  // depois de consumido — nunca reabre ao navegar de volta pro board depois.
  const [deepLinkTaskId] = useState(() => searchParams.get("taskId"));
  useEffect(() => {
    if (!deepLinkTaskId) return;
    fetch(`/api/painel/tarefas/${deepLinkTaskId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.task) setEditing(j.task);
      })
      .catch(() => {})
      .finally(() => {
        const next = new URLSearchParams(searchParams);
        next.delete("taskId");
        const nextStr = next.toString();
        router.replace(nextStr ? `${pathname}?${nextStr}` : pathname, {
          scroll: false,
        });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkTaskId]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const s of statuses)
      for (const t of board[s]) for (const tag of t.tags) set.add(tag);
    return [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [board, statuses]);

  // Ativo quando busca, algum filtro OU ordenação automática estão em uso —
  // nesse modo a lista exibida deixa de refletir 1:1 a `position` salva, então
  // o drag-and-drop é desabilitado para não persistir uma posição errada
  // (ver SortableCard/Column `disabled`). Volta a funcionar assim que a busca/
  // filtros são limpos e a ordenação volta para "manual".
  const dndDisabled = useMemo(() => {
    if (query.trim()) return true;
    if (sort !== "manual") return true;
    return countActiveFilters(filters) > 0;
  }, [query, sort, filters]);

  const visibleColumns = useMemo(
    () =>
      filters.status.length
        ? columns.filter((c) => filters.status.includes(c.status))
        : columns,
    [columns, filters.status],
  );

  /** Board pronto para exibição: busca → filtros → oculta concluídas antigas
   *  → ordena. Cada etapa roda por coluna. */
  const displayBoard = useMemo(() => {
    const next = {} as TaskBoard;
    const hiddenOldCounts: Partial<Record<TaskStatus, number>> = {};
    for (const status of statuses) {
      let list = board[status];
      if (query.trim()) list = list.filter((t) => taskMatchesQuery(t, query));
      list = applyTaskFilters(list, filters);

      if (
        space.board.doneStatuses.includes(status) &&
        hideOldDone.has(status)
      ) {
        const before = list.length;
        list = list.filter((t) => !isCompletedOlderThan(t, HIDE_OLD_DONE_DAYS));
        hiddenOldCounts[status] = before - list.length;
      } else if (space.board.doneStatuses.includes(status)) {
        hiddenOldCounts[status] = list.filter((t) =>
          isCompletedOlderThan(t, HIDE_OLD_DONE_DAYS),
        ).length;
      }

      next[status] = sortTasks(list, sort);
    }
    return { board: next, hiddenOldCounts };
  }, [
    board,
    statuses,
    query,
    filters,
    sort,
    hideOldDone,
    space.board.doneStatuses,
  ]);

  const findContainer = (id: string): TaskStatus | undefined => {
    if (statuses.includes(id as TaskStatus)) return id as TaskStatus;
    return statuses.find((s) => board[s].some((t) => t.id === id));
  };

  const onDragStart = (e: DragStartEvent) => {
    if (dndDisabled) return;
    const id = String(e.active.id);
    const c = findContainer(id);
    if (c) setActiveTask(board[c].find((t) => t.id === id) ?? null);
  };

  const onDragOver = (e: DragOverEvent) => {
    if (dndDisabled) return;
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
    if (dndDisabled) {
      setActiveTask(null);
      return;
    }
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

  // Feature-045.6: some na hora; volta com aviso se o servidor recusar.
  // Antes recarregava o quadro inteiro depois de cada exclusão.
  const handleDelete = async (id: string) => {
    setEditing(null);
    const before = board;
    await optimisticAction({
      apply: () =>
        setBoard((prev) => {
          const next = { ...prev };
          for (const s of Object.keys(next) as TaskStatus[])
            next[s] = next[s].filter((t) => t.id !== id);
          return next;
        }),
      rollback: () => setBoard(before),
      request: () => fetch(`/api/painel/tarefas/${id}`, { method: "DELETE" }),
      errorMessage: "Não foi possível excluir a tarefa.",
    });
  };

  return (
    // `h-full` (não um calc de viewport arbitrário): o `<main>` do PanelShell
    // já entrega exatamente a altura disponível abaixo do header — recalcular
    // aqui duplicaria a mesma conta e diverge se o header mudar de altura.
    <div className="flex h-full min-h-0 flex-col p-1">
      <div className="mb-4 flex items-center justify-between">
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

      <TarefasToolbar
        query={query}
        onQueryChange={setQuery}
        filters={filters}
        onFiltersChange={setFilters}
        statusOptions={columns}
        team={team}
        allTags={allTags}
        sort={sort}
        onSortChange={setSort}
        accent={space.accent}
        onManageTemplates={() => setShowTemplateManager(true)}
      />

      {dndDisabled && !loading && (
        <p className="mb-3 flex items-center gap-1.5 text-[11px] text-amber-300/70">
          <Lock className="h-3 w-3" />
          Arrastar-e-soltar desativado com busca, filtros ou ordenação
          automática ativos — limpe-os e volte para &quot;Ordem manual&quot;
          para reorganizar.
        </p>
      )}

      {loading ? (
        <BoardSkeleton />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
        >
          <div className="flex min-h-0 flex-1 gap-4 overflow-x-auto pb-4">
            {visibleColumns.map((col) => (
              <Column
                key={col.status}
                status={col.status}
                label={labelOf[col.status]}
                tasks={displayBoard.board[col.status]}
                spaceId={space.id}
                tagColors={tagColors}
                totalRaw={board[col.status].length}
                dndDisabled={dndDisabled}
                collapsed={collapsed.has(col.status)}
                onToggleCollapse={() => toggleCollapse(col.status)}
                onCardClick={(t) => setEditing(t)}
                isDoneColumn={space.board.doneStatuses.includes(col.status)}
                hideOld={hideOldDone.has(col.status)}
                onToggleHideOld={() => toggleHideOldDone(col.status)}
                hiddenOldCount={displayBoard.hiddenOldCounts[col.status] ?? 0}
                olderCount={Math.max(
                  0,
                  (closedTotals[col.status] ?? 0) - board[col.status].length,
                )}
                onShowOlder={() => setShowAllClosed(true)}
              />
            ))}
          </div>
          <DragOverlay>
            {activeTask ? (
              <TarefaCard
                task={activeTask}
                spaceId={space.id}
                tagColors={tagColors}
              />
            ) : null}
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
            showTaskCategoryFields={space.showTaskCategoryFields}
            showTaskDateShortcuts={space.showTaskDateShortcuts}
            requireWorkContext={space.requireClientForOperationalTasks}
            currentUserId={currentUserId}
            currentUserName={currentUserName}
            space={space.id}
            isAdmin={isAdmin}
            accent={space.accent}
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
          {/* MyFamily: tarefa concluída é histórico de execução (Jornada,
           *  ProjectPlan, relatórios, cobrança PJ) — sem exclusão pelo fluxo
           *  normal, mesma regra de backend em softDeleteTask. Botão some
           *  em vez de aparecer desabilitado: o aviso "Tarefa concluída" já
           *  fica visível dentro do form logo abaixo. Outros Spaces mantêm
           *  o botão sempre, mesmo pra tarefa concluída. */}
          {!(
            space.id === "myfamily" &&
            space.board.doneStatuses.includes(editing.status)
          ) && (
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
          )}
          <TarefaForm
            initial={editing}
            statusOptions={columns}
            showClients={space.showClients}
            showAssignee={space.showAssignee}
            showTaskCategoryFields={space.showTaskCategoryFields}
            showTaskDateShortcuts={space.showTaskDateShortcuts}
            requireWorkContext={space.requireClientForOperationalTasks}
            currentUserId={currentUserId}
            currentUserName={currentUserName}
            space={space.id}
            doneStatuses={space.board.doneStatuses}
            isAdmin={isAdmin}
            accent={space.accent}
            onCancel={() => setEditing(null)}
            onSuccess={() => {
              setEditing(null);
              fetchBoard();
            }}
            onKickoffMeetingStarted={(meeting, template) =>
              setKickoffMeeting({ meeting, template })
            }
          />
        </Modal>
      )}

      {/* Sala da Meeting de Kickoff (PR11, correção pós-#294 item 14) */}
      {kickoffMeeting && (
        <MeetingRoomModal
          space={space}
          meeting={kickoffMeeting.meeting}
          template={kickoffMeeting.template}
          onClose={() => setKickoffMeeting(null)}
          onEnded={() => {
            setKickoffMeeting(null);
            fetchBoard();
          }}
        />
      )}

      {/* Modelos de checklist */}
      {showTemplateManager && (
        <ChecklistTemplateManager
          space={space}
          onClose={() => setShowTemplateManager(false)}
        />
      )}
    </div>
  );
}
