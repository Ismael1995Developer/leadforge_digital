"use client";

/**
 * Área Projetos (MyFamily C2) — listagem com filtro por etapa atual.
 *
 * Os filtros mandam o CODE para o servidor (`?filtro=BETA`); o rótulo é só
 * o texto do chip. A contagem de cada chip vem da mesma resposta.
 *
 * C2.2: Kanban (por etapa atual, com arraste) e Lista, sobre exatamente os
 * mesmos dados — trocar de modo não refaz consulta nem muda número nenhum.
 */

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FolderKanban, LayoutGrid, List, Plus } from "lucide-react";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import {
  PROJECT_STAGE_FILTERS,
  type ProjectStageFilter,
  type ProjectWorkspaceListDTO,
} from "@backend/lib/planejamentos/workspace";
import { FILTER_LABELS } from "./labels";
import { NovoProjetoModal } from "./NovoProjetoModal";
import { ProjetoPlanoCard } from "./ProjetoPlanoCard";
import { ProjetosKanban } from "./ProjetosKanban";
import { ProjetosLista } from "./ProjetosLista";

type ViewMode = "kanban" | "lista";
const VIEW_STORAGE_KEY = "lf:projetos:view";

export function ProjetosWorkspaceView({
  isAdmin,
  label,
}: {
  isAdmin: boolean;
  /** Rótulo da área neste espaço (`projectsLabel`) — a feature é a mesma. */
  label: string;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<ProjectStageFilter>("ALL");
  const [view, setView] = useState<ViewMode>("kanban");

  // Preferência de visualização por navegador — só conveniência; o servidor
  // devolve os mesmos projetos nas duas.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
      if (saved === "kanban" || saved === "lista") setView(saved);
    } catch {
      /* storage indisponível */
    }
  }, []);

  function changeView(next: ViewMode) {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* storage indisponível */
    }
  }
  const [data, setData] = useState<ProjectWorkspaceListDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch(`/api/painel/planejamentos?filtro=${filter}`)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!r.ok || !j?.projects) {
          setError(j?.error || "Não foi possível carregar os projetos.");
          return;
        }
        setData(j);
      })
      .catch(() => setError("Sem resposta do servidor."))
      .finally(() => setLoading(false));
  }, [filter]);

  useEffect(load, [load]);

  const novoProjeto = isAdmin && (
    <button
      type="button"
      onClick={() => setCreating(true)}
      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/90 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
    >
      <Plus className="h-4 w-4" aria-hidden />
      Novo projeto
    </button>
  );

  return (
    <PanelPage className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <FolderKanban className="h-5 w-5 text-emerald-300" aria-hidden />
          <h1 className="text-lg font-bold text-white">{label}</h1>
        </div>
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Visualização"
            className="flex rounded-lg border border-white/10 p-0.5"
          >
            {(
              [
                ["kanban", "Kanban", LayoutGrid],
                ["lista", "Lista", List],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                onClick={() => changeView(id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  view === id
                    ? "bg-white/10 text-white"
                    : "text-navy-100/60 hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
                {label}
              </button>
            ))}
          </div>
          {novoProjeto}
        </div>
      </header>

      <div
        role="tablist"
        aria-label="Filtrar por etapa"
        className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
      >
        {PROJECT_STAGE_FILTERS.map((f) => {
          const active = f === filter;
          return (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(f)}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                active
                  ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-100"
                  : "border-white/10 text-navy-100/60 hover:bg-white/5 hover:text-white"
              }`}
            >
              {FILTER_LABELS[f]}
              {data && (
                <span className="ml-1.5 text-navy-100/40">
                  {data.counts[f]}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {loading && !data ? (
        <div
          className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
          aria-busy="true"
          aria-label="Carregando projetos"
        >
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              data-testid="projeto-skeleton"
              className="h-64 animate-pulse rounded-xl border border-white/10 bg-white/5"
            />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
          <p className="text-sm text-red-300">{error}</p>
          <button
            type="button"
            onClick={load}
            className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 hover:bg-white/5"
          >
            Tentar de novo
          </button>
        </div>
      ) : data && data.projects.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-white/10 p-10 text-center">
          <p className="text-sm text-navy-100/60">
            {filter === "ALL"
              ? "Nenhum projeto criado."
              : `Nenhum projeto em ${FILTER_LABELS[filter]}.`}
          </p>
          {filter === "ALL" && novoProjeto}
        </div>
      ) : data ? (
        // Kanban e Lista consomem a MESMA resposta; "Concluídos" é lista
        // (coluna de concluídos deixaria o Kanban largo demais).
        view === "kanban" && filter !== "COMPLETED" ? (
          <ProjetosKanban
            projects={data.projects}
            isAdmin={isAdmin}
            onChanged={load}
          />
        ) : view === "lista" || filter === "COMPLETED" ? (
          <ProjetosLista projects={data.projects} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {data.projects.map((p) => (
              <ProjetoPlanoCard key={p.id} project={p} />
            ))}
          </div>
        )
      ) : null}

      {creating && (
        <NovoProjetoModal
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            router.push(`/dashboard/planejamentos/${id}`);
          }}
        />
      )}
    </PanelPage>
  );
}
