"use client";

/**
 * Histórico de pesquisas de prospecção (Google Maps) — lista, arquiva e
 * restaura `ProspectSearch`. Painel próprio, separado da lista "Buscas" de
 * `GoogleMapsProspectingView` (que lista EXECUÇÕES/jobs, não pesquisas — uma
 * mesma pesquisa pode ter vários jobs ao longo do tempo).
 *
 * Só arquivamento (soft delete via `deletedAt`, reversível) — nunca exclusão
 * física. Ver o cabeçalho de `lib/prospect/scrape/repository.ts` (seção
 * "Histórico de pesquisas") para a auditoria de relacionamentos que embasa
 * essa decisão: `ProspectScrapeJob.searchId` é obrigatório e sem cascade, e
 * não há política de retenção definida em nenhum lugar do projeto que
 * autorize apagar histórico de execução.
 */

import { useCallback, useEffect, useState } from "react";
import { Archive, ArchiveRestore, History, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

interface ProspectSearchListItemDTO {
  id: string;
  name: string;
  keyword: string | null;
  city: string | null;
  state: string | null;
  segment: string | null;
  category: string | null;
  source: string;
  lastRunAt: string | null;
  lastRunCount: number;
  createdAt: string;
  archivedAt: string | null;
  companiesCount: number;
  activeJobCount: number;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function SearchHistoryPanel() {
  const [searches, setSearches] = useState<ProspectSearchListItemDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const load = useCallback((includeArchived: boolean) => {
    setLoading(true);
    fetch(
      `/api/painel/prospect/searches${includeArchived ? "?includeArchived=1" : ""}`,
    )
      .then(async (r) => {
        if (!r.ok) {
          const payload = await r.json().catch(() => null);
          toast.error(
            payload?.error || "Não foi possível carregar as pesquisas.",
          );
          return null;
        }
        return r.json();
      })
      .then((payload) => setSearches(payload?.searches ?? []))
      .catch(() => toast.error("Não foi possível carregar as pesquisas."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (expanded) load(showArchived);
  }, [expanded, showArchived, load]);

  const archive = useCallback(
    async (search: ProspectSearchListItemDTO) => {
      if (
        !window.confirm(
          `Arquivar a pesquisa "${search.name}"? As ${search.companiesCount} empresa(s) já coletadas continuam disponíveis; a pesquisa só sai da lista ativa e pode ser restaurada depois.`,
        )
      ) {
        return;
      }
      setBusyId(search.id);
      try {
        const res = await fetch(
          `/api/painel/prospect/searches/${search.id}/archive`,
          { method: "POST" },
        );
        if (!res.ok) {
          const payload = await res.json().catch(() => null);
          toast.error(
            payload?.error || "Não foi possível arquivar a pesquisa.",
          );
          return;
        }
        toast.success("Pesquisa arquivada.");
        load(showArchived);
      } finally {
        setBusyId(null);
      }
    },
    [load, showArchived],
  );

  const restore = useCallback(
    async (search: ProspectSearchListItemDTO) => {
      setBusyId(search.id);
      try {
        const res = await fetch(
          `/api/painel/prospect/searches/${search.id}/restore`,
          { method: "POST" },
        );
        if (!res.ok) {
          const payload = await res.json().catch(() => null);
          toast.error(
            payload?.error || "Não foi possível restaurar a pesquisa.",
          );
          return;
        }
        toast.success("Pesquisa restaurada.");
        load(showArchived);
      } finally {
        setBusyId(null);
      }
    },
    [load, showArchived],
  );

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-white">
          <History className="h-4 w-4 text-navy-100/50" aria-hidden="true" />
          Histórico de pesquisas
        </span>
        <span className="text-xs text-navy-100/40">
          {expanded ? "Ocultar" : "Ver / arquivar pesquisas"}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-white/10 px-4 py-3">
          <div className="mb-3 flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-navy-100/60">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-white/20 bg-transparent"
              />
              Mostrar arquivadas
            </label>
          </div>

          {loading ? (
            <p className="text-sm text-navy-100/40">Carregando…</p>
          ) : searches.length === 0 ? (
            <p className="text-sm text-navy-100/40">
              {showArchived
                ? "Nenhuma pesquisa arquivada."
                : "Nenhuma pesquisa ativa."}
            </p>
          ) : (
            <div className="grid gap-2">
              {searches.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-navy-950/30 px-3 py-2"
                >
                  <div className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-sm font-medium text-white">
                      {s.name}
                    </span>
                    {s.archivedAt && (
                      <Badge variant="default" size="sm">
                        Arquivada em {fmtDate(s.archivedAt)}
                      </Badge>
                    )}
                    {s.activeJobCount > 0 && (
                      <Badge variant="warning" size="sm">
                        {s.activeJobCount} em andamento
                      </Badge>
                    )}
                    <span className="text-xs text-navy-100/40">
                      {s.companiesCount} empresa(s) coletada(s) · última busca
                      em {fmtDate(s.lastRunAt)}
                    </span>
                  </div>
                  {s.archivedAt ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busyId === s.id}
                      onClick={() => void restore(s)}
                    >
                      {busyId === s.id ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <ArchiveRestore
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      )}
                      Restaurar
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busyId === s.id || s.activeJobCount > 0}
                      title={
                        s.activeJobCount > 0
                          ? "Aguarde a busca em andamento terminar (ou cancele-a) antes de arquivar."
                          : undefined
                      }
                      onClick={() => void archive(s)}
                    >
                      {busyId === s.id ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Arquivar
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
