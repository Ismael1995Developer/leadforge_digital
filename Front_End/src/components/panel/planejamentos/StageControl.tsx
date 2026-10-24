"use client";

/**
 * Controle de etapa no topo do detalhe do projeto (C2.2): etapa atual em
 * destaque, "Etapa X de N", gate das tarefas obrigatórias e as ações
 * [← Voltar] / [Próxima etapa →]. Colaborador vê tudo, sem as ações.
 *
 * O botão bloqueado é só aviso: o servidor recusa o avanço de qualquer jeito
 * enquanto houver obrigatória aberta.
 *
 * Admin também cancela o projeto (com motivo); cancelado, o controle vira um
 * aviso com o motivo e as ações Reativar / Excluir.
 */

import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Layers,
  Lock,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type {
  ProjectCardDTO,
  StageWorkloadDTO,
} from "@backend/lib/planejamentos/workspace";
import {
  describeStageMoves,
  stageGateBreakdownLines,
  stageGateMessage,
} from "@backend/lib/planejamentos/stage-flow";
import {
  ProjectCancelDialog,
  ProjectConfirmDialog,
  StageAdvanceDialog,
  StageInitializeDialog,
  StageRevertDialog,
} from "./StageDialogs";
import {
  requestProjectCancel,
  requestProjectDelete,
  requestProjectReactivate,
  requestStageAdvance,
  requestStageInitialize,
  requestStageRevert,
} from "./stage-actions";
import { fmtInstantDate } from "./labels";

type Dialog =
  | "advance"
  | "revert"
  | "initialize"
  | "cancel"
  | "reactivate"
  | "delete"
  | null;

export function StageControl({
  project,
  stages,
  pendingRequiredTitles,
  awaitingClientApproval = false,
  isAdmin,
  onChanged,
  onDeleted,
}: {
  project: ProjectCardDTO;
  stages: StageWorkloadDTO[];
  /** Títulos das obrigatórias abertas da etapa atual (só exibição). */
  pendingRequiredTitles: string[];
  /** PLANNING com Client: só a aprovação dele inicia o Desenvolvimento. */
  awaitingClientApproval?: boolean;
  isAdmin: boolean;
  onChanged: () => void;
  /** Depois de excluir o projeto (a tela atual deixa de existir). */
  onDeleted?: () => void;
}) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const moves = describeStageMoves(stages);
  const completed = project.overallStatus === "COMPLETED";
  const gate = project.stageGate;
  const locked =
    Boolean(gate && gate.requiredOpen > 0) || awaitingClientApproval;

  const done = () => {
    setDialog(null);
    onChanged();
  };

  const cancelDialog = dialog === "cancel" && (
    <ProjectCancelDialog
      projectName={project.name}
      onCancel={() => setDialog(null)}
      onConfirm={(reason) => requestProjectCancel(project.id, reason)}
      onDone={done}
    />
  );
  const cancelButton = isAdmin && !completed && (
    <button
      type="button"
      onClick={() => setDialog("cancel")}
      className="inline-flex items-center gap-1.5 rounded-lg border border-red-400/30 px-3 py-2 text-sm font-medium text-red-200/80 hover:bg-red-500/10 hover:text-red-100"
    >
      <Ban className="h-4 w-4" aria-hidden />
      Cancelar projeto
    </button>
  );

  if (project.cancellation) {
    return (
      <section
        aria-label="Projeto cancelado"
        className="rounded-xl border border-red-400/30 bg-red-400/5 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider text-red-200/70">
              Projeto
            </p>
            <p className="text-2xl font-bold uppercase tracking-wide text-white">
              Cancelado
            </p>
            <p className="text-xs text-navy-100/60">
              Em {fmtInstantDate(project.cancellation.cancelledAt)}
              {project.currentStage
                ? ` · parou em ${project.currentStage.label}`
                : ""}
            </p>
            {project.cancellation.reason && (
              <p className="mt-1 text-sm text-red-100">
                Motivo: {project.cancellation.reason}
              </p>
            )}
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDialog("delete")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-400/30 px-3 py-2 text-sm font-medium text-red-200/80 hover:bg-red-500/10 hover:text-red-100"
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                Excluir projeto
              </button>
              <button
                type="button"
                onClick={() => setDialog("reactivate")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
              >
                <RotateCcw className="h-4 w-4" aria-hidden />
                Reativar projeto
              </button>
            </div>
          )}
        </div>
        {dialog === "reactivate" && (
          <ProjectConfirmDialog
            title="Reativar projeto"
            confirmLabel="Reativar"
            tone="positive"
            onCancel={() => setDialog(null)}
            onConfirm={() => requestProjectReactivate(project.id)}
            onDone={done}
          >
            <p>
              O projeto volta para{" "}
              <strong className="text-white">
                {project.currentStage?.label ?? "a etapa em que parou"}
              </strong>
              .
            </p>
            <p className="text-xs text-navy-100/60">
              As tarefas canceladas junto com o projeto continuam canceladas —
              reabra as que forem retomadas.
            </p>
          </ProjectConfirmDialog>
        )}
        {dialog === "delete" && (
          <ProjectConfirmDialog
            title="Excluir projeto"
            confirmLabel="Excluir projeto"
            tone="danger"
            onCancel={() => setDialog(null)}
            onConfirm={() => requestProjectDelete(project.id)}
            onDone={() => {
              setDialog(null);
              (onDeleted ?? onChanged)();
            }}
          >
            <p>
              Excluir <strong className="text-white">{project.name}</strong>?
            </p>
            <p className="text-xs text-navy-100/60">
              O projeto some de todas as listas. O histórico (tarefas, horas e
              chamados) continua guardado.
            </p>
          </ProjectConfirmDialog>
        )}
      </section>
    );
  }

  if (project.stageCount === 0) {
    return (
      <section
        aria-label="Etapa do projeto"
        className="rounded-xl border border-amber-400/30 bg-amber-400/5 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-amber-100">
              <Layers className="h-4 w-4" aria-hidden />
              Projeto sem etapas
            </p>
            <p className="mt-1 text-xs text-navy-100/60">
              Criado antes das etapas existirem. Tarefas antigas ficam em “Sem
              etapa” até serem classificadas.
            </p>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              {cancelButton}
              <button
                type="button"
                onClick={() => setDialog("initialize")}
                className="rounded-lg bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
              >
                Inicializar etapas padrão
              </button>
            </div>
          )}
        </div>
        {dialog === "initialize" && (
          <StageInitializeDialog
            onCancel={() => setDialog(null)}
            onConfirm={() => requestStageInitialize(project.id)}
            onDone={done}
          />
        )}
        {cancelDialog}
      </section>
    );
  }

  const label = completed
    ? "Concluído"
    : (project.currentStage?.label ?? moves.current?.label ?? "—");

  return (
    <section
      aria-label="Etapa do projeto"
      className="rounded-xl border border-sky-400/30 bg-sky-400/5 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wider text-sky-200/70">
            {completed ? "Projeto" : "Etapa atual"}
          </p>
          <p className="text-2xl font-bold uppercase tracking-wide text-white">
            {label}
          </p>
          <p className="text-xs text-navy-100/60">
            {completed
              ? `${project.stageCount} de ${project.stageCount} etapas`
              : `Etapa ${project.currentStage?.number ?? "—"} de ${project.stageCount}`}
          </p>
          {!completed && gate && (
            <p
              className={`mt-1 text-sm ${locked ? "text-amber-200" : "text-emerald-200"}`}
            >
              {gate.requiredTotal === 0
                ? "Nenhuma tarefa obrigatória nesta etapa."
                : `${gate.requiredDone}/${gate.requiredTotal} tarefas obrigatórias concluídas.`}
            </p>
          )}
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            {cancelButton}
            <button
              type="button"
              onClick={() => setDialog("revert")}
              disabled={!moves.revert}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 text-sm font-medium text-navy-100/80 hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Voltar
            </button>
            {!completed && (
              <button
                type="button"
                onClick={() => setDialog("advance")}
                disabled={!moves.advance || locked}
                aria-describedby={
                  awaitingClientApproval
                    ? "stage-client-approval"
                    : locked
                      ? "stage-gate-pending"
                      : undefined
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Próxima etapa
                {locked ? (
                  <Lock className="h-4 w-4" aria-label="bloqueado" />
                ) : (
                  <ArrowRight className="h-4 w-4" aria-hidden />
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {!completed && awaitingClientApproval && (
        <div
          id="stage-client-approval"
          role="status"
          className="mt-3 text-sm text-amber-100"
        >
          <p className="font-semibold">Aguardando aprovação do cliente.</p>
          <p className="mt-0.5 text-xs text-amber-100/80">
            O Desenvolvimento inicia automaticamente quando o cliente aprovar o
            planejamento pelo link enviado.
          </p>
        </div>
      )}

      {!completed && gate && gate.requiredOpen > 0 && (
        <div id="stage-gate-pending" className="mt-3 text-sm text-amber-100">
          <p>
            {gate.remaining?.breakdown
              ? // QA/Beta (Rodada 4): mesma mensagem que o servidor devolve
                // ao recusar o avanço, com o detalhe por motivo.
                stageGateMessage(gate.requiredOpen, gate.remaining.stageCode)
              : gate.requiredOpen === 1
                ? "Falta 1 tarefa obrigatória."
                : `Faltam ${gate.requiredOpen} tarefas obrigatórias.`}
          </p>
          {gate.remaining &&
            stageGateBreakdownLines(gate.remaining).length > 0 && (
              <p className="mt-1 text-xs text-amber-100/80">
                {stageGateBreakdownLines(gate.remaining).join(" · ")}
              </p>
            )}
          {pendingRequiredTitles.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs text-amber-100/80">
              {pendingRequiredTitles.map((t, i) => (
                <li key={`${t}-${i}`}>{t}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {dialog === "advance" && moves.advance && (
        <StageAdvanceDialog
          fromLabel={moves.advance.fromLabel}
          toLabel={moves.advance.toLabel}
          isBeta={moves.advance.fromCode === "BETA"}
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            requestStageAdvance(project.id, moves.advance!.fromCode)
          }
          onDone={done}
        />
      )}
      {dialog === "revert" && moves.revert && (
        <StageRevertDialog
          fromLabel={moves.revert.fromLabel}
          toLabel={moves.revert.toLabel}
          warrantyWarning={moves.revert.warrantyWarning}
          onCancel={() => setDialog(null)}
          onConfirm={(reason) =>
            requestStageRevert(project.id, moves.revert!.stageCode, reason)
          }
          onDone={done}
        />
      )}
      {cancelDialog}
    </section>
  );
}
