"use client";

/**
 * Kanban de projetos por ETAPA ATUAL (C2.2).
 *
 * Arrastar não move nada sozinho: o card só troca de coluna depois que o
 * servidor aceitou (a lista é recarregada). Avançar passa pelo MESMO gate da
 * tela de detalhe; voltar exige justificativa. Só vizinho — pular etapa é
 * recusado antes mesmo de sair da tela.
 *
 * Concluídos não viram coluna (o Kanban ficaria largo demais): ficam no
 * filtro "Concluídos", em lista.
 */

import { useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import type { ProjectPlanStageCode } from "@prisma/client";
import { PROJECT_PLAN_STAGE_TEMPLATE } from "@backend/lib/planejamentos/stages";
import {
  planKanbanMove,
  type ProjectCardDTO,
} from "@backend/lib/planejamentos/workspace";
import { ProjetoKanbanCard } from "./ProjetoKanbanCard";
import { StageAdvanceDialog, StageRevertDialog } from "./StageDialogs";
import { requestStageAdvance, requestStageRevert } from "./stage-actions";

const STAGE_LABELS = new Map(
  PROJECT_PLAN_STAGE_TEMPLATE.map((s) => [s.code, s.label]),
);

/** Coluna extra dos projetos legados — some quando não há nenhum. */
const NO_STAGE = "SEM_ETAPAS";

interface PendingMove {
  project: ProjectCardDTO;
  kind: "FORWARD" | "BACKWARD";
  toLabel: string;
}

function Column({
  id,
  label,
  count,
  children,
}: {
  id: string;
  label: string;
  count: number;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={`flex w-64 shrink-0 flex-col rounded-xl border p-2 transition-colors ${
        isOver
          ? "border-sky-400/60 bg-sky-400/10"
          : "border-white/10 bg-white/[0.03]"
      }`}
    >
      <h3 className="mb-2 flex items-baseline justify-between px-1 text-xs font-semibold uppercase tracking-wider text-navy-100/60">
        {label}
        <span className="text-navy-100/30">{count}</span>
      </h3>
      <div className="flex flex-1 flex-col gap-2">{children}</div>
    </section>
  );
}

function DraggableCard({
  project,
  disabled,
}: {
  project: ProjectCardDTO;
  disabled: boolean;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: project.id,
    disabled,
  });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={isDragging ? "opacity-40" : undefined}
    >
      <ProjetoKanbanCard project={project} />
    </div>
  );
}

export function ProjetosKanban({
  projects,
  isAdmin,
  onChanged,
}: {
  projects: ProjectCardDTO[];
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const [dragging, setDragging] = useState<ProjectCardDTO | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  // Concluído não entra em coluna de etapa (fica no filtro "Concluídos").
  const active = projects.filter((p) => p.overallStatus !== "COMPLETED");
  const legacy = active.filter((p) => p.stageCount === 0);
  const byStage = (code: ProjectPlanStageCode) =>
    active.filter((p) => p.stageCount > 0 && p.currentStage?.code === code);
  const completed = projects.filter((p) => p.overallStatus === "COMPLETED");

  function onDragEnd(e: DragEndEvent) {
    setDragging(null);
    const project = active.find((p) => p.id === e.active.id);
    const target = e.over?.id ? String(e.over.id) : null;
    if (!project || !target || target === NO_STAGE) return;
    const move = planKanbanMove(
      project.currentStage?.code ?? null,
      target as ProjectPlanStageCode,
    );
    if (move.kind === "INVALID") {
      setError(move.reason);
      return;
    }
    setError(null);
    setPending({
      project,
      kind: move.kind,
      toLabel: STAGE_LABELS.get(target as ProjectPlanStageCode) ?? target,
    });
  }

  return (
    <div className="space-y-3">
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-sm text-amber-100"
        >
          {error}
        </p>
      )}
      <DndContext
        sensors={sensors}
        onDragStart={(e: DragStartEvent) =>
          setDragging(active.find((p) => p.id === e.active.id) ?? null)
        }
        onDragCancel={() => setDragging(null)}
        onDragEnd={onDragEnd}
      >
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2">
          {legacy.length > 0 && (
            <Column id={NO_STAGE} label="Sem etapas" count={legacy.length}>
              {legacy.map((p) => (
                <DraggableCard key={p.id} project={p} disabled />
              ))}
            </Column>
          )}
          {PROJECT_PLAN_STAGE_TEMPLATE.map((stage) => {
            const cards = byStage(stage.code);
            return (
              <Column
                key={stage.code}
                id={stage.code}
                label={stage.label}
                count={cards.length}
              >
                {cards.map((p) => (
                  <DraggableCard key={p.id} project={p} disabled={!isAdmin} />
                ))}
              </Column>
            );
          })}
        </div>
        <DragOverlay>
          {dragging && <ProjetoKanbanCard project={dragging} />}
        </DragOverlay>
      </DndContext>

      {completed.length > 0 && (
        <p className="text-xs text-navy-100/40">
          {completed.length}{" "}
          {completed.length === 1 ? "projeto concluído" : "projetos concluídos"}{" "}
          — veja no filtro “Concluídos”.
        </p>
      )}

      {pending?.kind === "FORWARD" && pending.project.currentStage && (
        <StageAdvanceDialog
          fromLabel={pending.project.currentStage.label}
          toLabel={pending.toLabel}
          isBeta={pending.project.currentStage.code === "BETA"}
          onCancel={() => setPending(null)}
          onConfirm={() =>
            requestStageAdvance(
              pending.project.id,
              pending.project.currentStage!.code,
            )
          }
          onDone={() => {
            setPending(null);
            onChanged();
          }}
        />
      )}
      {pending?.kind === "BACKWARD" && pending.project.currentStage && (
        <StageRevertDialog
          fromLabel={pending.project.currentStage.label}
          toLabel={pending.toLabel}
          warrantyWarning={pending.project.currentStage.code === "WARRANTY"}
          onCancel={() => setPending(null)}
          onConfirm={(reason) =>
            requestStageRevert(
              pending.project.id,
              pending.project.currentStage!.code,
              reason,
            )
          }
          onDone={() => {
            setPending(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
