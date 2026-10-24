"use client";

/**
 * Histórico de pesquisas de prospecção (Google Maps) — lista, arquiva,
 * restaura e (admin) exclui `ProspectSearch`. Painel próprio, separado da
 * lista "Buscas" de `GoogleMapsProspectingView` (que lista EXECUÇÕES/jobs,
 * não pesquisas — uma mesma pesquisa pode ter vários jobs ao longo do tempo).
 *
 * Arquivar é reversível e para qualquer usuário. Excluir é definitivo, só
 * para admin, e leva junto as empresas coletadas, as execuções e os logs —
 * clientes e negócios já importados pro CRM ficam. Ver o cabeçalho da seção
 * "Histórico de pesquisas" em `lib/prospect/scrape/repository.ts`. `isAdmin`
 * só decide o que mostrar; as rotas de exclusão exigem `requireAdmin`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  History,
  Loader2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@frontend/components/ui/Button";
import { Badge } from "@frontend/components/ui/Badge";
import { Pager } from "@frontend/components/panel/clientes/comercial/Pager";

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
  lastJobStatus:
    | "AGENDADO"
    | "PROCESSANDO"
    | "CONCLUIDO"
    | "FALHA"
    | "CANCELADO"
    | null;
}

interface DeleteResult {
  companiesDeleted: number;
  convertedCompanies: number;
}

/** Pesquisa que o "Excluir as com falha" leva: última execução em FALHA e
 *  nada rodando agora (o servidor reconfere os dois). */
function isFailed(search: ProspectSearchListItemDTO): boolean {
  return search.lastJobStatus === "FALHA" && search.activeJobCount === 0;
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const payload = await res.json().catch(() => null);
  return payload?.error || fallback;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function SearchHistoryPanel({ isAdmin = false }: { isAdmin?: boolean }) {
  const [searches, setSearches] = useState<ProspectSearchListItemDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  // Só a resposta da última consulta vale (cliques rápidos em "Próxima").
  const lastRequest = useRef(0);

  const load = useCallback((includeArchived: boolean, targetPage: number) => {
    const request = ++lastRequest.current;
    setLoading(true);
    const params = new URLSearchParams({ page: String(targetPage) });
    if (includeArchived) params.set("includeArchived", "1");
    fetch(`/api/painel/prospect/searches?${params}`)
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
      .then((payload) => {
        if (request !== lastRequest.current) return;
        const rows: ProspectSearchListItemDTO[] = payload?.searches ?? [];
        // A página ficou vazia (ex.: arquivou/excluiu a última dela): volta uma.
        if (rows.length === 0 && targetPage > 1) {
          setPage(targetPage - 1);
          return;
        }
        setSearches(rows);
        setTotal(payload?.total ?? rows.length);
        if (payload?.pageSize) setPageSize(payload.pageSize);
      })
      .catch(() => toast.error("Não foi possível carregar as pesquisas."))
      .finally(() => {
        if (request === lastRequest.current) setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (expanded) load(showArchived, page);
  }, [expanded, showArchived, page, load]);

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
        load(showArchived, page);
      } finally {
        setBusyId(null);
      }
    },
    [load, showArchived, page],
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
        load(showArchived, page);
      } finally {
        setBusyId(null);
      }
    },
    [load, showArchived, page],
  );

  const remove = useCallback(
    async (search: ProspectSearchListItemDTO) => {
      if (
        !window.confirm(
          `EXCLUIR DEFINITIVAMENTE a pesquisa "${search.name}"?\n\nApaga a pesquisa, as execuções, os logs e as ${search.companiesCount} empresa(s) coletadas por ela. Clientes e negócios já importados para o CRM continuam lá.\n\nNão dá para desfazer.`,
        )
      ) {
        return;
      }
      setBusyId(search.id);
      try {
        const res = await fetch(`/api/painel/prospect/searches/${search.id}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          toast.error(
            await errorMessage(res, "Não foi possível excluir a pesquisa."),
          );
          return;
        }
        const result = (await res.json()) as DeleteResult;
        toast.success(
          result.convertedCompanies > 0
            ? `Pesquisa excluída: ${result.companiesDeleted} empresa(s) apagada(s); ${result.convertedCompanies} continua(m) no CRM.`
            : `Pesquisa excluída: ${result.companiesDeleted} empresa(s) apagada(s).`,
        );
        load(showArchived, page);
      } finally {
        setBusyId(null);
      }
    },
    [load, showArchived, page],
  );

  const failed = searches.filter(isFailed);

  const removeFailed = useCallback(async () => {
    const alvo = searches.filter(isFailed);
    if (alvo.length === 0) return;
    const empresas = alvo.reduce((n, s) => n + s.companiesCount, 0);
    if (
      !window.confirm(
        `EXCLUIR DEFINITIVAMENTE ${alvo.length} pesquisa(s) cuja última busca falhou?\n\nApaga as pesquisas, as execuções, os logs e ${empresas} empresa(s) coletadas por elas. Clientes e negócios já importados para o CRM continuam lá.\n\nNão dá para desfazer.`,
      )
    ) {
      return;
    }
    setBulkBusy(true);
    try {
      const res = await fetch("/api/painel/prospect/searches/excluir-falhas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: alvo.map((s) => s.id) }),
      });
      if (!res.ok) {
        toast.error(
          await errorMessage(res, "Não foi possível excluir as pesquisas."),
        );
        return;
      }
      const result = (await res.json()) as {
        deleted: unknown[];
        skipped: unknown[];
      };
      toast.success(
        result.skipped.length > 0
          ? `${result.deleted.length} pesquisa(s) excluída(s); ${result.skipped.length} não se qualificava(m) mais e ficou(aram).`
          : `${result.deleted.length} pesquisa(s) excluída(s).`,
      );
      load(showArchived, page);
    } finally {
      setBulkBusy(false);
    }
  }, [searches, load, showArchived, page]);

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
          {expanded
            ? "Ocultar"
            : isAdmin
              ? "Ver / arquivar / excluir pesquisas"
              : "Ver / arquivar pesquisas"}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-white/10 px-4 py-3">
          <div className="mb-3 flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-navy-100/60">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => {
                  setShowArchived(e.target.checked);
                  setPage(1);
                }}
                className="h-3.5 w-3.5 rounded border-white/20 bg-transparent"
              />
              Mostrar arquivadas
            </label>
            {isAdmin && failed.length > 0 && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={bulkBusy || busyId !== null}
                onClick={() => void removeFailed()}
              >
                {bulkBusy ? (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Excluir {failed.length} com falha
                {total > pageSize ? " nesta página" : ""}
              </Button>
            )}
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
                    {isFailed(s) && (
                      <Badge variant="error" size="sm">
                        Última busca falhou
                      </Badge>
                    )}
                    <span className="text-xs text-navy-100/40">
                      {s.companiesCount} empresa(s) coletada(s) · última busca
                      em {fmtDate(s.lastRunAt)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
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
                    {isAdmin && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-red-300 hover:text-red-200"
                        disabled={
                          busyId === s.id || bulkBusy || s.activeJobCount > 0
                        }
                        title={
                          s.activeJobCount > 0
                            ? "Aguarde a busca em andamento terminar (ou cancele-a) antes de excluir."
                            : "Excluir definitivamente (não dá para desfazer)"
                        }
                        onClick={() => void remove(s)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Excluir
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          <Pager
            page={page}
            pageSize={pageSize}
            total={total}
            onChange={setPage}
          />
        </div>
      )}
    </div>
  );
}
