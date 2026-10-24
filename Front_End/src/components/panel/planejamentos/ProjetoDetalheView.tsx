"use client";

/**
 * Detalhe do projeto (MyFamily C2) — cabeçalho, abas e ações.
 *
 * Tudo exibido vem de `GET /api/painel/planejamentos/:id`. Ações: avançar
 * e voltar etapa no controle do topo (admin, rotas finas sobre o service
 * central), classificar tarefa e nova tarefa na etapa (TarefaForm de sempre). Nenhuma regra de etapa, reserva, garantia ou
 * cobrança é recalculada no navegador.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { Modal } from "@frontend/components/panel/Modal";
import { TarefaForm } from "@frontend/components/panel/tarefas/TarefaForm";
import { projectsLabel, type SpaceConfig } from "@backend/lib/spaces/config";
import type {
  ProjectTaskRowDTO,
  ProjectWorkspaceDetailDTO,
  StageWorkloadDTO,
} from "@backend/lib/planejamentos/workspace";
import { planningAwaitsClientApproval } from "@backend/lib/planejamentos/planning-approval-rules";
import type { ChecklistItem } from "@backend/lib/tarefas/types";
import { fmtDuration } from "@backend/lib/tarefas/time";
import {
  BetaPanel,
  GarantiaPanel,
  HorasComplementaresAlert,
} from "./BetaGarantiaPanels";
import { EtapasTimeline } from "./EtapasTimeline";
import { OVERALL_STATUS_VIEW, fmtDateOnly } from "./labels";
import { ProgressBar } from "./ProjetoPlanoCard";
import { PortalVisibilityToggle } from "./PortalVisibilityToggle";
import { ProjectClientControl } from "./ProjectClientControl";
import { ProjetoHorasTab } from "./ProjetoHorasTab";
import { ProjetoReunioes } from "./ProjetoReunioes";
import { ProjetoRelatoriosTab } from "./ProjetoRelatoriosTab";
import { ProjetoTarefasTab } from "./ProjetoTarefasTab";
import { ProjetoTicketsTab } from "./ProjetoTicketsTab";
import { StageControl } from "./StageControl";
import { StageHistory } from "./StageHistory";
import {
  ProjetoBetaLifecyclePanel,
  ProjetoConclusaoPanel,
  ProjetoDefinicaoPanel,
  ProjetoGarantiaLifecyclePanel,
  ProjetoPlanejamentoTecnicoPanel,
} from "./ProjetoLifecyclePanels";

export const PROJECT_TABS = [
  { id: "visao-geral", label: "Visão Geral" },
  { id: "etapas", label: "Etapas" },
  { id: "tarefas", label: "Tarefas" },
  { id: "tickets", label: "Tickets" },
  { id: "horas", label: "Horas" },
  { id: "relatorios", label: "Relatórios" },
] as const;

type TabId = (typeof PROJECT_TABS)[number]["id"];

function Kpi({
  label,
  value,
  sub,
  tone = "text-white",
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-3">
      <p className="text-[11px] uppercase tracking-wider text-navy-100/40">
        {label}
      </p>
      <p className={`mt-1 text-lg font-bold ${tone}`}>{value}</p>
      {sub && <p className="text-xs text-navy-100/50">{sub}</p>}
    </div>
  );
}

export function ProjetoVisaoGeral({
  detail,
  onMeetingsChanged,
  isAdmin = false,
  onCreateTask,
}: {
  detail: ProjectWorkspaceDetailDTO;
  onMeetingsChanged?: () => void;
  isAdmin?: boolean;
  /** Tarefa nova a partir do planejamento — o mesmo fluxo da aba Tarefas. */
  onCreateTask?: (stageId: string, stageLabel: string) => void;
}) {
  const p = detail.project;
  const stage = p.currentStage?.code;
  const lc = detail.lifecycle;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Kpi
          label="Etapa atual"
          value={p.currentStage?.label ?? "—"}
          sub={OVERALL_STATUS_VIEW[p.overallStatus].label}
        />
        <Kpi
          label="Progresso"
          value={
            p.progress.progressPercent == null
              ? "—"
              : `${p.progress.progressPercent}%`
          }
          sub="Só tarefas planejadas"
        />
        <Kpi
          label="Horas"
          value={fmtDuration(p.hours.executedSeconds)}
          sub={`de ${fmtDuration(p.hours.estimatedMinutes * 60)} planejadas`}
        />
        <Kpi
          label="Tarefas"
          value={`${p.progress.doneTaskCount} / ${p.progress.plannedTaskCount}`}
          sub="concluídas / total"
        />
        <Kpi
          label="Tickets"
          value={String(p.tickets.total)}
          sub={`${p.tickets.betaBugs + p.tickets.warrantyBugs} bugs · ${p.tickets.betaImprovements + p.tickets.warrantyImprovements} melhorias`}
        />
        <Kpi
          label="Prazo"
          value={fmtDateOnly(p.endDate)}
          sub={p.overdue ? "Atrasado" : `Início ${fmtDateOnly(p.startDate)}`}
          tone={p.overdue ? "text-red-300" : "text-white"}
        />
      </div>

      {/* O aviso aparece enquanto houver bug marcado ou reserva estourada,
          mesmo depois de o Beta terminar — o excedente não some sozinho. */}
      <HorasComplementaresAlert view={detail.complementaryHours} />

      {lc && (stage === "BACKLOG" || stage === "PLANNING") && (
        <ProjetoDefinicaoPanel
          lifecycle={lc}
          projectId={p.id}
          isAdmin={isAdmin}
          onRefresh={onMeetingsChanged}
        />
      )}
      {lc &&
        (stage === "PLANNING" || stage === "DEVELOPMENT" || stage === "QA") && (
          <ProjetoPlanejamentoTecnicoPanel
            lifecycle={lc}
            project={p}
            isAdmin={isAdmin}
            onRefresh={onMeetingsChanged}
            tasks={detail.tasks}
            stages={detail.stages}
            onCreateTask={onCreateTask}
          />
        )}
      {p.currentStage?.code === "BETA" && <BetaPanel project={p} />}
      {lc && stage === "BETA" && <ProjetoBetaLifecyclePanel lifecycle={lc} />}
      <GarantiaPanel project={p} occurrenceHours={detail.occurrenceHours} />
      {lc && (stage === "WARRANTY" || stage === "BETA") && (
        <ProjetoGarantiaLifecyclePanel lifecycle={lc} />
      )}
      {lc && stage === "CLOSING" && <ProjetoConclusaoPanel lifecycle={lc} />}
      <ProjetoReunioes
        projectId={p.id}
        meetings={detail.meetings}
        onLinked={() => onMeetingsChanged?.()}
        canLink={isAdmin}
      />

      <StageHistory transitions={detail.transitions} stages={detail.stages} />

      {p.objective && stage !== "BACKLOG" && stage !== "PLANNING" && (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4">
          <p className="mb-1 text-[11px] uppercase tracking-wider text-navy-100/40">
            Objetivo
          </p>
          <p className="whitespace-pre-wrap text-sm text-navy-100/80">
            {p.objective}
          </p>
        </div>
      )}
    </div>
  );
}

export function ProjetoDetalheView({
  projectId,
  space,
  isAdmin,
  currentUserId,
  currentUserName,
}: {
  projectId: string;
  space: SpaceConfig;
  isAdmin: boolean;
  currentUserId?: string;
  currentUserName?: string;
}) {
  const [detail, setDetail] = useState<ProjectWorkspaceDetailDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{
    message: string;
    notFound: boolean;
  } | null>(null);
  const [tab, setTab] = useState<TabId>("visao-geral");
  const [newTask, setNewTask] = useState<{
    stageId: string | null;
    stageLabel: string;
    /** Reteste (Rodada 4): tentativa anterior que pré-preenche o form. */
    retestOf?: {
      id: string;
      title: string;
      description: string | null;
      checklist: ChecklistItem[];
    };
  } | null>(null);
  const [retestError, setRetestError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch(`/api/painel/planejamentos/${projectId}`)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!r.ok || !j?.detail) {
          setError({
            message: j?.error || "Não foi possível carregar o projeto.",
            notFound: r.status === 404,
          });
          return;
        }
        setDetail(j.detail);
      })
      .catch(() =>
        setError({ message: "Sem resposta do servidor.", notFound: false }),
      )
      .finally(() => setLoading(false));
  }, [projectId]);

  useEffect(load, [load]);

  async function classifyTask(
    taskId: string,
    patch: {
      projectPlanStageId?: string | null;
      requiredForStageCompletion?: boolean;
    },
  ): Promise<string | null> {
    try {
      const res = await fetch(
        `/api/painel/planejamentos/${projectId}/tarefas/${taskId}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        },
      );
      const j = await res.json().catch(() => null);
      load();
      return res.ok ? null : j?.error || "Não foi possível alterar a tarefa.";
    } catch {
      return "Falha de conexão.";
    }
  }

  /**
   * "Criar reteste" (Rodada 4, §7): lê a tentativa anterior pela rota de
   * sempre (descrição e checklist não vêm na linha da aba) e abre o
   * formulário NORMAL pré-preenchido. Nada é gravado aqui — só ao salvar.
   */
  async function openRetest(task: ProjectTaskRowDTO, stage: StageWorkloadDTO) {
    setRetestError(null);
    try {
      const res = await fetch(`/api/painel/tarefas/${task.id}`);
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.task) {
        setRetestError(j?.error || "Não foi possível abrir a tentativa.");
        return;
      }
      setNewTask({
        stageId: stage.id,
        stageLabel: stage.label,
        retestOf: {
          id: task.id,
          title: j.task.title,
          description: j.task.description ?? null,
          checklist: j.task.checklist ?? [],
        },
      });
    } catch {
      setRetestError("Falha de conexão.");
    }
  }

  if (loading && !detail) {
    return (
      <PanelPage className="space-y-4">
        <div
          data-testid="projeto-detalhe-skeleton"
          aria-busy="true"
          aria-label="Carregando projeto"
          className="h-28 animate-pulse rounded-xl border border-white/10 bg-white/5"
        />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="h-20 animate-pulse rounded-xl border border-white/10 bg-white/5"
            />
          ))}
        </div>
      </PanelPage>
    );
  }

  if (error || !detail) {
    return (
      <PanelPage className="space-y-4">
        <Link
          href="/dashboard/planejamentos"
          className="inline-flex items-center gap-1 text-xs text-navy-100/60 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          {projectsLabel(space)}
        </Link>
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
          <p className="text-sm text-red-300">
            {error?.notFound
              ? "Projeto não encontrado — pode ter sido removido ou pertencer a outro espaço."
              : (error?.message ?? "Não foi possível carregar o projeto.")}
          </p>
          {!error?.notFound && (
            <button
              type="button"
              onClick={load}
              className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 hover:bg-white/5"
            >
              Tentar de novo
            </button>
          )}
        </div>
      </PanelPage>
    );
  }

  const p = detail.project;
  const status = OVERALL_STATUS_VIEW[p.overallStatus];
  // Só exibição, mas calculada no SERVIDOR pela mesma função do gate
  // (`stageGateBlockers` → `summarizeStageGate`, via resumo operacional):
  // a tela nunca tem uma régua própria de "pendente" (Rodada 4, §3).
  const pendingRequiredTitles = p.stageGate?.remaining?.titles ?? [];
  const lc = detail.lifecycle;
  const awaitingClientApproval = Boolean(
    lc &&
      planningAwaitsClientApproval({
        hasClient: Boolean(p.client),
        lifecycleGated: lc.warrantyDays != null || lc.betaDays != null,
        currentStageCode: p.currentStage?.code,
        approvalStatus: lc.planningApprovalStatus,
        approvedByClient: lc.planningApprovedByClient,
      }),
  );

  return (
    <PanelPage className="space-y-4">
      <Link
        href="/dashboard/planejamentos"
        className="inline-flex items-center gap-1 text-xs text-navy-100/60 hover:text-white"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        {projectsLabel(space)}
      </Link>

      <header className="rounded-xl border border-white/10 bg-white/5 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-white">{p.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`rounded-full border px-2 py-0.5 font-medium ${status.className}`}
              >
                <span aria-hidden>● </span>
                {status.label}
              </span>
              {p.currentStage && (
                <span className="text-navy-100/60">{p.currentStage.label}</span>
              )}
            </div>
            <ProjectClientControl
              key={p.client?.id ?? "sem-cliente"}
              projectId={p.id}
              client={p.client}
              canEdit={isAdmin}
              onChanged={load}
            />
            {/* Rastreabilidade de ORIGEM — não é vínculo de correção. */}
            {detail.originTicket && (
              <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-navy-100/60">
                <span>
                  Origem: Chamado{" "}
                  <strong className="font-mono text-white">
                    {detail.originTicket.code}
                  </strong>
                  {detail.originTicket.subject
                    ? ` — ${detail.originTicket.subject}`
                    : ""}
                </span>
                <Link
                  href={`/dashboard/tickets?ticketId=${detail.originTicket.id}`}
                  className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200"
                >
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                  Abrir chamado
                </Link>
              </p>
            )}
            {isAdmin && (
              <PortalVisibilityToggle
                key={String(detail.ticketPortal.visible)}
                projectId={p.id}
                portal={detail.ticketPortal}
                onChanged={load}
              />
            )}
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-navy-100/40">Início</dt>
              <dd className="text-white">{fmtDateOnly(p.startDate)}</dd>
            </div>
            <div>
              <dt className="text-navy-100/40">Prazo</dt>
              <dd className={p.overdue ? "text-red-300" : "text-white"}>
                {fmtDateOnly(p.endDate)}
                {p.overdue ? " · atrasado" : ""}
              </dd>
            </div>
            <div>
              <dt className="text-navy-100/40">Horas estimadas</dt>
              <dd className="text-white">
                {fmtDuration(p.hours.estimatedMinutes * 60)}
              </dd>
            </div>
            <div>
              <dt className="text-navy-100/40">Horas executadas</dt>
              <dd className="text-white">
                {fmtDuration(p.hours.executedSeconds)}
              </dd>
            </div>
          </dl>
        </div>
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-xs">
            <span className="text-navy-100/50">Progresso</span>
            <span className="font-medium text-white">
              {p.progress.progressPercent == null
                ? "—"
                : `${p.progress.progressPercent}%`}
            </span>
          </div>
          <ProgressBar percent={p.progress.progressPercent} />
        </div>
      </header>

      <StageControl
        project={p}
        stages={detail.stages}
        pendingRequiredTitles={pendingRequiredTitles}
        awaitingClientApproval={awaitingClientApproval}
        isAdmin={isAdmin}
        onChanged={load}
        onDeleted={() => window.location.assign("/dashboard/planejamentos")}
      />

      <div
        role="tablist"
        aria-label="Seções do projeto"
        className="-mx-1 flex gap-1 overflow-x-auto border-b border-white/10 px-1"
      >
        {PROJECT_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`painel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={`shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
              tab === t.id
                ? "border-emerald-400 text-white"
                : "border-transparent text-navy-100/50 hover:text-white"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`painel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "visao-geral" && (
          <ProjetoVisaoGeral
            detail={detail}
            onMeetingsChanged={load}
            isAdmin={isAdmin}
            // Mesma regra do "Nova tarefa" da aba Tarefas (o backend
            // reconfere: só vincula tarefa a projeto em andamento).
            onCreateTask={
              p.planStatus === "IN_PROGRESS"
                ? (stageId, stageLabel) => setNewTask({ stageId, stageLabel })
                : undefined
            }
          />
        )}
        {tab === "etapas" && (
          <EtapasTimeline
            stages={detail.stages}
            currentStageCode={p.currentStage?.code ?? null}
            betaBugTrackedSeconds={detail.occurrenceHours.betaBugSeconds}
          />
        )}
        {tab === "tarefas" && retestError && (
          <p role="alert" className="mb-3 text-sm text-red-300">
            {retestError}
          </p>
        )}
        {tab === "tarefas" && (
          <ProjetoTarefasTab
            stages={detail.stages}
            tasks={detail.tasks}
            canCreate={p.planStatus === "IN_PROGRESS"}
            onCreateInStage={(stageId, stageLabel) =>
              setNewTask({ stageId, stageLabel })
            }
            canClassify={isAdmin}
            onClassify={classifyTask}
            doneStatuses={space.board.doneStatuses}
            onCreateRetest={openRetest}
          />
        )}
        {tab === "tickets" && <ProjetoTicketsTab tickets={detail.tickets} />}
        {tab === "horas" && <ProjetoHorasTab detail={detail} />}
        {tab === "relatorios" && <ProjetoRelatoriosTab detail={detail} />}
      </div>

      {newTask &&
        (() => {
          // Etapa real (com `code`) resolvida de `detail.stages` — a mesma
          // fonte que `ProjetoTarefasTab` já usa pra listar/agrupar. `null`
          // no grupo "Sem etapa" (cai no formulário sem contexto de fase,
          // como uma Task avulsa — Rodada 2 §1: sem `projectPlanStageId`,
          // sem comportamento contextual).
          const stage = newTask.stageId
            ? detail.stages.find((s) => s.id === newTask.stageId)
            : undefined;
          return (
            <Modal
              title={
                newTask.retestOf
                  ? `Reteste — ${newTask.stageLabel}`
                  : `Nova tarefa — ${newTask.stageLabel}`
              }
              onClose={() => setNewTask(null)}
            >
              <TarefaForm
                defaultStatus={space.board.defaultStatus}
                statusOptions={space.board.columns}
                showClients={space.showClients}
                showAssignee={space.showAssignee}
                showTaskCategoryFields={space.showTaskCategoryFields}
                showTaskDateShortcuts={space.showTaskDateShortcuts}
                currentUserId={currentUserId}
                currentUserName={currentUserName}
                space={space.id}
                doneStatuses={space.board.doneStatuses}
                projectPlanId={p.id}
                projectPlanName={p.name}
                projectPlanStageId={newTask.stageId ?? undefined}
                projectPlanStageCode={stage?.code}
                projectPlanStageLabel={stage?.label}
                projectPlanClientName={p.client?.companyName}
                retestOf={newTask.retestOf}
                isAdmin={isAdmin}
                accent={space.accent}
                onCancel={() => setNewTask(null)}
                onSuccess={() => {
                  setNewTask(null);
                  load();
                }}
              />
            </Modal>
          );
        })()}
    </PanelPage>
  );
}
