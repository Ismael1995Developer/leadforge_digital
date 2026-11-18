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
import { Archive, KanbanSquare, Plus, Table2, Trash2, Zap } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { ProjetoForm } from "./ProjetoForm";
import { ProjetoCard } from "./ProjetoCard";
import { ProjetosTable } from "./ProjetosTable";
import {
  PROJECT_FLOWS,
  PROJECT_FLOW_IDS,
  getFlowBoardStages,
  getServicesByFlow,
  REWORK_STAGE_ID,
  type ProjectFlowId,
  type ProjectStage,
} from "@backend/lib/projetos/config";
import { ProjetosArquivado } from "./ProjetosArquivado";
import type { ProjectBoard, ProjectDTO } from "@backend/lib/projetos/types";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";

type ViewMode = "kanban" | "table" | "archive";

function SortableCard({
  project,
  onClick,
}: {
  project: ProjectDTO;
  onClick: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: project.id });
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
      <ProjetoCard project={project} onClick={onClick} />
    </div>
  );
}

function Column({
  stage,
  projects,
  onCardClick,
}: {
  stage: ProjectStage;
  projects: ProjectDTO[];
  onCardClick: (p: ProjectDTO) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const isRework = stage.kind === "rework";
  return (
    <div className="flex w-72 shrink-0 flex-col">
      <div className="mb-2 flex items-center justify-between px-1">
        <h3
          className={`text-xs font-semibold uppercase tracking-wider ${
            isRework ? "text-red-400/70" : "text-navy-100/50"
          }`}
        >
          {stage.label}
        </h3>
        <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-navy-100/40">
          {projects.length}
        </span>
      </div>
      <div
        ref={setNodeRef}
        className={`flex min-h-[120px] flex-1 flex-col gap-2 rounded-xl border p-2 transition-colors ${
          isRework ? "border-red-500/20" : "border-white/5"
        } ${isOver ? "bg-white/5" : "bg-navy-950/40"}`}
      >
        <SortableContext
          items={projects.map((p) => p.id)}
          strategy={verticalListSortingStrategy}
        >
          {projects.map((p) => (
            <SortableCard
              key={p.id}
              project={p}
              onClick={() => onCardClick(p)}
            />
          ))}
        </SortableContext>
      </div>
    </div>
  );
}

export function ProjetosBoard() {
  const [view, setView] = useState<ViewMode>("kanban");
  const [flow, setFlow] = useState<ProjectFlowId>("gd");
  const stages = useMemo(() => getFlowBoardStages(flow), [flow]);
  const stageIds = useMemo(() => stages.map((s) => s.id), [stages]);

  const emptyBoard = useCallback(
    () =>
      Object.fromEntries(
        stageIds.map((s) => [s, [] as ProjectDTO[]]),
      ) as ProjectBoard,
    [stageIds],
  );

  const [board, setBoard] = useState<ProjectBoard>(emptyBoard);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [activeProject, setActiveProject] = useState<ProjectDTO | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<ProjectDTO | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const fetchBoard = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch(`/api/painel/projetos?flow=${flow}`);
      if (res.ok) {
        const { board: b } = await res.json();
        const next = emptyBoard();
        for (const s of stageIds) next[s] = b[s] ?? [];
        setBoard(next);
      }
    } finally {
      setLoading(false);
    }
  }, [flow, emptyBoard, stageIds]);

  useEffect(() => {
    if (view === "kanban") fetchBoard();
  }, [fetchBoard, view, refreshKey]);

  const findContainer = (id: string): string | undefined => {
    if (stageIds.includes(id)) return id;
    return stageIds.find((s) => board[s].some((p) => p.id === id));
  };

  const onDragStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    const c = findContainer(id);
    if (c) setActiveProject(board[c].find((p) => p.id === id) ?? null);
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
      const moved = fromItems.find((p) => p.id === activeId);
      if (!moved) return prev;
      let overIndex = toItems.findIndex((p) => p.id === overId);
      if (overIndex === -1) overIndex = toItems.length;
      return {
        ...prev,
        [from]: fromItems.filter((p) => p.id !== activeId),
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
    stage: string,
    position: number,
    reworkReason?: string,
  ) => {
    try {
      const res = await fetch(`/api/painel/projetos/${id}/mover`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage, position, reworkReason }),
      });
      if (!res.ok) throw new Error();
      // Atualiza motivo/flag de reprova no card local.
      fetchBoard();
    } catch {
      fetchBoard();
    }
  };

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    setActiveProject(null);
    if (!over) return;
    const activeId = String(active.id);
    const to = findContainer(String(over.id));
    if (!to) return;

    const items = board[to];
    const oldIndex = items.findIndex((p) => p.id === activeId);
    let newIndex = items.findIndex((p) => p.id === String(over.id));
    if (newIndex === -1) newIndex = items.length - 1;
    if (oldIndex === -1) return;

    // Ao entrar na coluna de reprova, captura o motivo.
    let reworkReason: string | undefined;
    if (to === REWORK_STAGE_ID) {
      const reason = window.prompt(
        "Motivo da reprova (documentação ou inspeção):",
        "",
      );
      if (reason === null) {
        fetchBoard(); // cancelou → desfaz
        return;
      }
      reworkReason = reason.trim();
    }

    const reordered = arrayMove(items, oldIndex, newIndex);
    setBoard((prev) => ({ ...prev, [to]: reordered }));
    persistMove(activeId, to, newIndex < 0 ? 0 : newIndex, reworkReason);
  };

  const handleDelete = async (id: string) => {
    setEditing(null);
    await fetch(`/api/painel/projetos/${id}`, { method: "DELETE" });
    setRefreshKey((k) => k + 1);
  };

  const afterSave = () => {
    setShowCreate(false);
    setEditing(null);
    setRefreshKey((k) => k + 1);
  };

  return (
    // `h-full` (não um calc de viewport arbitrário): o `<main>` do PanelShell
    // já entrega exatamente a altura disponível abaixo do header (mesmo
    // padrão de TarefasBoard.tsx).
    <div className="flex h-full min-h-0 flex-col p-1">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Zap className="h-6 w-6 text-cyan-400" />
          <h1 className="text-2xl font-bold text-white">Projetos</h1>
        </div>

        <div className="flex items-center gap-2">
          {/* Alternador de visão */}
          <div className="flex rounded-lg border border-white/10 p-0.5">
            <button
              type="button"
              onClick={() => setView("kanban")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                view === "kanban"
                  ? "bg-cyan-500/20 text-cyan-300"
                  : "text-navy-100/50 hover:text-white"
              }`}
            >
              <KanbanSquare className="h-4 w-4" />
              Kanban
            </button>
            <button
              type="button"
              onClick={() => setView("table")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                view === "table"
                  ? "bg-cyan-500/20 text-cyan-300"
                  : "text-navy-100/50 hover:text-white"
              }`}
            >
              <Table2 className="h-4 w-4" />
              Tabela
            </button>
            <button
              type="button"
              onClick={() => setView("archive")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                view === "archive"
                  ? "bg-cyan-500/20 text-cyan-300"
                  : "text-navy-100/50 hover:text-white"
              }`}
            >
              <Archive className="h-4 w-4" />
              Arquivos
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-cyan-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
          >
            <Plus className="h-4 w-4" />
            Novo projeto
          </button>
        </div>
      </div>

      {view === "kanban" && (
        <>
          {/* Seletor de fluxo (cada fluxo tem suas próprias etapas) */}
          <div className="mb-4 flex flex-wrap gap-2">
            {PROJECT_FLOW_IDS.map((fid) => (
              <button
                key={fid}
                type="button"
                onClick={() => setFlow(fid)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                  flow === fid
                    ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-300"
                    : "border-white/10 text-navy-100/50 hover:text-white"
                }`}
              >
                {PROJECT_FLOWS[fid].name}
              </button>
            ))}
          </div>

          {loading ? (
            <PanelSkeleton variant="board" label="Carregando quadro" />
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCorners}
              onDragStart={onDragStart}
              onDragOver={onDragOver}
              onDragEnd={onDragEnd}
            >
              <div className="flex flex-1 gap-4 overflow-x-auto pb-4">
                {stages.map((stage) => (
                  <Column
                    key={stage.id}
                    stage={stage}
                    projects={board[stage.id] ?? []}
                    onCardClick={(p) => setEditing(p)}
                  />
                ))}
              </div>
              <DragOverlay>
                {activeProject ? <ProjetoCard project={activeProject} /> : null}
              </DragOverlay>
            </DndContext>
          )}
        </>
      )}

      {view === "table" && (
        <div className="flex-1 overflow-auto">
          <ProjetosTable
            onEdit={(p) => setEditing(p)}
            refreshKey={refreshKey}
          />
        </div>
      )}

      {view === "archive" && (
        <div className="flex-1 overflow-auto">
          <ProjetosArquivado refreshKey={refreshKey} />
        </div>
      )}

      {/* Criar */}
      {showCreate && (
        <Modal title="Novo projeto" onClose={() => setShowCreate(false)}>
          <ProjetoForm
            defaultServiceType={getServicesByFlow(flow)[0]?.id}
            onSuccess={afterSave}
            onCancel={() => setShowCreate(false)}
          />
        </Modal>
      )}

      {/* Editar */}
      {editing && (
        <Modal title="Editar projeto" onClose={() => setEditing(null)}>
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
          <ProjetoForm
            initial={editing}
            onSuccess={afterSave}
            onCancel={() => setEditing(null)}
          />
        </Modal>
      )}
    </div>
  );
}
