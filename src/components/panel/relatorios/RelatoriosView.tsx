"use client";

import { useEffect, useState } from "react";
import {
  FileBarChart2,
  Timer,
  ListTodo,
  CalendarClock,
  Presentation,
} from "lucide-react";
import { JornadaView } from "@/components/panel/jornada/JornadaView";
import { TarefasReportView } from "./TarefasReportView";
import { PlanejamentosReportView } from "./PlanejamentosReportView";
import { ReunioesReportView } from "./ReunioesReportView";
import type { SpaceConfig } from "@/lib/spaces/config";
import type { UserDTO } from "@/lib/usuarios/types";

interface RelatoriosViewProps {
  space: SpaceConfig;
  currentUserId: string;
  currentUserName: string;
  currentUserEmail: string;
  isAdmin: boolean;
}

type ReportTab = "jornada" | "tarefas" | "planejamentos" | "reunioes";

const TABS: { id: ReportTab; label: string; icon: React.ElementType }[] = [
  { id: "jornada", label: "Jornada", icon: Timer },
  { id: "tarefas", label: "Tarefas", icon: ListTodo },
  { id: "planejamentos", label: "Planejamentos", icon: CalendarClock },
  { id: "reunioes", label: "Reuniões", icon: Presentation },
];

/**
 * Área de Relatórios — 4 abas sobre dados já existentes (Jornada, Tarefas,
 * Planejamentos, Reuniões), sem nenhuma entidade nova. "Jornada" reaproveita
 * `JornadaView` inteira (mesma tela já usada em /dashboard/jornada); as
 * outras 3 são leitura agregada nova (ver lib/relatorios).
 */
export function RelatoriosView({
  space,
  currentUserId,
  currentUserName,
  currentUserEmail,
  isAdmin,
}: RelatoriosViewProps) {
  const [tab, setTab] = useState<ReportTab>("jornada");
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]);
  const [plans, setPlans] = useState<{ id: string; name: string }[]>([]);

  // Time do espaço — usado pelos filtros "Responsável"/"Usuário" das abas
  // Tarefas e Reuniões. Mesma rota já usada por JornadaView.
  useEffect(() => {
    fetch("/api/painel/usuarios")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) =>
        setTeam(
          j?.users?.map((u: UserDTO) => ({ id: u.id, name: u.name })) ?? [],
        ),
      )
      .catch(() => {});
  }, []);

  // Planejamentos existentes — usado pelo filtro "Planejamento" da aba
  // Tarefas. Reaproveita a própria rota de relatório (sem período, página
  // grande) em vez de criar um endpoint só para preencher um <select>.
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

  return (
    // Sem calc de viewport: a página só flui normalmente e quem rola é o
    // `<main>` do PanelShell — nenhuma aba (Jornada incluída) tem região
    // interna de altura travada aqui.
    <div className="flex flex-col">
      <div className="p-1 pb-0">
        <div className="mb-6 flex items-center gap-3">
          <FileBarChart2 className={`h-6 w-6 ${space.accent.text}`} />
          <div>
            <h1 className="text-2xl font-bold text-white">Relatórios</h1>
            <p className="text-sm text-navy-100/50">
              Jornada, Tarefas, Planejamentos e Reuniões consolidados por
              período.
            </p>
          </div>
        </div>

        <div className="mb-6 flex flex-wrap gap-1 rounded-lg border border-white/10 p-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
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
      </div>

      {tab === "jornada" ? (
        <JornadaView
          space={space}
          currentUserId={currentUserId}
          currentUserName={currentUserName}
          currentUserEmail={currentUserEmail}
          isAdmin={isAdmin}
        />
      ) : (
        <div className="p-1 pt-0">
          {tab === "tarefas" && (
            <TarefasReportView space={space} team={team} plans={plans} />
          )}
          {tab === "planejamentos" && (
            <PlanejamentosReportView
              space={space}
              currentUserId={currentUserId}
              currentUserName={currentUserName}
              isAdmin={isAdmin}
            />
          )}
          {tab === "reunioes" && <ReunioesReportView team={team} />}
        </div>
      )}
    </div>
  );
}
