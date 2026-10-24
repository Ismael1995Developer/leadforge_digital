"use client";

import { useEffect, useMemo, useState } from "react";
import {
  FileBarChart2,
  LayoutDashboard,
  Timer,
  ListChecks,
  CalendarClock,
  FolderKanban,
  Inbox,
  Presentation,
} from "lucide-react";
import { TarefasReportView } from "./TarefasReportView";
import { PlanejamentosReportView } from "./PlanejamentosReportView";
import { ReunioesReportView } from "./ReunioesReportView";
import { ExecutivoReportView } from "./ExecutivoReportView";
import { HelpdeskReportView } from "./HelpdeskReportView";
import { ProjetosReportView } from "./ProjetosReportView";
import { JornadaReportTab } from "./JornadaReportTab";
import { ReportActions } from "./ReportActions";
import {
  ReportFiltersBar,
  initialReportFilters,
  type ReportFiltersState,
} from "./ReportFiltersBar";
import { periodLabel } from "@backend/lib/relatorios/period";
import type { ReportKind } from "@backend/lib/relatorios/validation";
import { projectsLabel, type SpaceConfig } from "@backend/lib/spaces/config";
import type { UserDTO } from "@backend/lib/usuarios/types";

interface RelatoriosViewProps {
  space: SpaceConfig;
  currentUserId: string;
  currentUserName: string;
  currentUserEmail: string;
  isAdmin: boolean;
}

type ReportTab = ReportKind | "planejamentos";

interface TabDef {
  id: ReportTab;
  label: string;
  icon: React.ElementType;
}

/** Abas disponíveis NESTE espaço — o servidor recusa o resto do mesmo jeito. */
function tabsFor(space: SpaceConfig): TabDef[] {
  const tabs: TabDef[] = [
    { id: "executivo", label: "Executivo", icon: LayoutDashboard },
    { id: "jornada", label: "Jornada", icon: Timer },
    { id: "tarefas", label: "Tarefas", icon: ListChecks },
  ];
  if (space.showProjectWorkspace) {
    tabs.push({
      id: "projetos",
      label: projectsLabel(space),
      icon: FolderKanban,
    });
  } else {
    tabs.push({
      id: "planejamentos",
      label: "Planejamentos",
      icon: CalendarClock,
    });
  }
  if (space.showTickets) {
    tabs.push({ id: "tickets", label: "Help Desk", icon: Inbox });
  }
  tabs.push({ id: "reunioes", label: "Reuniões", icon: Presentation });
  return tabs;
}

const KIND_TITLES: Record<ReportKind, string> = {
  executivo: "Resumo Executivo",
  jornada: "Jornada",
  tarefas: "Tarefas",
  projetos: "Projetos",
  tickets: "Tickets e SLA",
  reunioes: "Reuniões",
};

/**
 * Área de Relatórios (MyFamily Fase C3): Executivo, Jornada, Tarefas,
 * Projetos, Help Desk e Reuniões com UM conjunto de filtros (período,
 * colaborador, projeto) e as ações Imprimir / Baixar PDF / Enviar por
 * e-mail. Toda agregação acontece no servidor (ver lib/relatorios).
 */
export function RelatoriosView({
  space,
  currentUserId,
  currentUserName,
  currentUserEmail,
  isAdmin,
}: RelatoriosViewProps) {
  const tabs = useMemo(() => tabsFor(space), [space]);
  const [tab, setTab] = useState<ReportTab>("executivo");
  const [filters, setFilters] =
    useState<ReportFiltersState>(initialReportFilters);
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]);
  const [plans, setPlans] = useState<{ id: string; name: string }[]>([]);
  const [printedAt, setPrintedAt] = useState(() => new Date());

  // Equipe — só admin filtra por colaborador (a lista de usuários é admin).
  useEffect(() => {
    if (!isAdmin) return;
    fetch("/api/painel/usuarios")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) =>
        setTeam(
          j?.users?.map((u: UserDTO) => ({ id: u.id, name: u.name })) ?? [],
        ),
      )
      .catch(() => {});
  }, [isAdmin]);

  // Projetos para o filtro — reaproveita a rota de relatório já existente.
  useEffect(() => {
    fetch("/api/painel/relatorios/planejamentos?pageSize=100")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) =>
        setPlans(
          (j?.report?.plans?.items ?? []).map(
            (p: { id: string; name: string }) => ({ id: p.id, name: p.name }),
          ),
        ),
      )
      .catch(() => {});
  }, []);

  // "Gerado em" do cabeçalho impresso = a hora da impressão.
  useEffect(() => {
    const update = () => setPrintedAt(new Date());
    window.addEventListener("beforeprint", update);
    return () => window.removeEventListener("beforeprint", update);
  }, []);

  const kind: ReportKind | null = tab === "planejamentos" ? null : tab;
  const exportKinds = tabs
    .filter((t): t is TabDef & { id: ReportKind } => t.id !== "planejamentos")
    .map((t) => ({ id: t.id, label: KIND_TITLES[t.id] }));

  const userName = team.find((t) => t.id === filters.userId)?.name;
  const planName = plans.find((p) => p.id === filters.projectPlanId)?.name;
  const filterLabels = [
    tab === "jornada" && !isAdmin
      ? `Colaborador: ${currentUserName}`
      : userName
        ? `Colaborador: ${userName}`
        : null,
    planName && tab !== "jornada" ? `Projeto: ${planName}` : null,
  ].filter(Boolean) as string[];
  const periodText = [periodLabel(filters.from, filters.to), ...filterLabels]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="reports-print flex flex-col">
      {/* Cabeçalho só da impressão */}
      <div className="print-only mb-4 border-b border-slate-300 pb-3">
        <p className="text-xs">{space.name}</p>
        <p className="text-xl font-bold">
          Relatório {kind ? KIND_TITLES[kind] : "Planejamentos"}
        </p>
        <p className="text-xs">Período: {periodText}</p>
        <p className="text-xs">
          Gerado em{" "}
          {printedAt.toLocaleString("pt-BR", {
            dateStyle: "short",
            timeStyle: "short",
          })}
        </p>
      </div>

      <div className="print-hide p-1 pb-0">
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <FileBarChart2 className={`h-6 w-6 ${space.accent.text}`} />
            <div>
              <h1 className="text-2xl font-bold text-white">Relatórios</h1>
              <p className="text-sm text-navy-100/50">
                Indicadores do período, com impressão, PDF e envio por e-mail.
              </p>
            </div>
          </div>
          {kind && (
            <ReportActions
              kind={kind}
              kinds={exportKinds}
              filters={filters}
              periodText={periodText}
            />
          )}
        </div>

        <div
          role="tablist"
          aria-label="Relatórios"
          className="mb-4 flex gap-1 overflow-x-auto rounded-lg border border-white/10 p-1"
        >
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  tab === t.id
                    ? "bg-white/10 text-white"
                    : "text-navy-100/60 hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {tab !== "planejamentos" && (
          <ReportFiltersBar
            value={filters}
            onChange={setFilters}
            team={team}
            projects={plans}
            showUserFilter={isAdmin}
            userHint={
              tab === "jornada" && !isAdmin
                ? "Na Jornada você vê sempre a sua própria jornada."
                : undefined
            }
            showProjectFilter={tab !== "jornada"}
          />
        )}
      </div>

      <div className="p-1 pt-0">
        {tab === "executivo" && (
          <ExecutivoReportView filters={filters} onOpenTab={(t) => setTab(t)} />
        )}
        {tab === "jornada" && (
          <JornadaReportTab
            space={space}
            filters={filters}
            currentUserId={currentUserId}
            currentUserName={currentUserName}
            currentUserEmail={currentUserEmail}
            isAdmin={isAdmin}
          />
        )}
        {tab === "tarefas" && (
          <TarefasReportView space={space} filters={filters} />
        )}
        {tab === "projetos" && <ProjetosReportView filters={filters} />}
        {tab === "planejamentos" && (
          <PlanejamentosReportView
            space={space}
            currentUserId={currentUserId}
            currentUserName={currentUserName}
            isAdmin={isAdmin}
          />
        )}
        {tab === "tickets" && (
          <HelpdeskReportView filters={filters} onFiltersChange={setFilters} />
        )}
        {tab === "reunioes" && <ReunioesReportView filters={filters} />}
      </div>
    </div>
  );
}
