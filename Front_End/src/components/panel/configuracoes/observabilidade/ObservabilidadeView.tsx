"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Download,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { LogLevelBadge } from "./LogLevelBadge";
import { LogDetailModal } from "./LogDetailModal";
import {
  buildLogsQuery,
  buildExportUrl,
  computeTotalPages,
  defaultPeriod,
  PAGE_SIZE,
} from "@backend/lib/observability/client";
import type {
  LogLevel,
  TechnicalLogListFilters,
  TechnicalLogListResult,
  TechnicalLogCounters,
} from "@backend/lib/observability/types";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import {
  SEARCH_DEBOUNCE_MS,
  isAbortError,
  useLatestRequest,
} from "@frontend/hooks/useLatestRequest";

const EMPTY_COUNTERS: TechnicalLogCounters = {
  critical: 0,
  error: 0,
  warn: 0,
  total: 0,
};

const LEVEL_OPTIONS: LogLevel[] = ["CRITICAL", "ERROR", "WARN", "INFO"];

type Filters = Omit<TechnicalLogListFilters, "page" | "pageSize">;

function initialFilters(): Filters {
  return { ...defaultPeriod() };
}

export function ObservabilidadeView() {
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TechnicalLogListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const firstLoad = useRef(true);

  // Feature-045.3: só a última busca vale (a anterior é cancelada).
  const nextSignal = useLatestRequest();
  const fetchLogs = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    setError(false);
    try {
      const query = buildLogsQuery({ ...filters, page, pageSize: PAGE_SIZE });
      const res = await fetch(`/api/painel/observabilidade/logs?${query}`, {
        signal: nextSignal(),
      });
      if (!res.ok) throw new Error("falha ao buscar logs");
      const body: TechnicalLogListResult = await res.json();
      setData(body);
      setLastUpdated(new Date());
    } catch (error) {
      if (isAbortError(error)) return;
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [filters, page, nextSignal]);

  // Debounce de filtro/página — mesmo padrão de ClientesList.tsx. Sem
  // atualização automática por polling (só manual, via botão "Atualizar").
  useEffect(() => {
    const t = setTimeout(fetchLogs, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [fetchLogs]);

  const counters = data?.counters ?? EMPTY_COUNTERS;
  const logs = data?.logs ?? [];
  const totalPages = data ? computeTotalPages(data.total, data.pageSize) : 1;

  function updateFilter<K extends keyof Filters>(key: K, value: Filters[K]) {
    setPage(1);
    setFilters((prev) => ({ ...prev, [key]: value }));
  }

  function toggleLevelCard(level: LogLevel) {
    setPage(1);
    setFilters((prev) => ({
      ...prev,
      level: prev.level === level ? undefined : level,
    }));
  }

  function clearFilters() {
    setPage(1);
    setFilters(initialFilters());
  }

  async function copyRequestId(requestId: string) {
    try {
      await navigator.clipboard.writeText(requestId);
      setCopiedId(requestId);
      setTimeout(() => setCopiedId((c) => (c === requestId ? null : c)), 1500);
    } catch {
      /* clipboard indisponível */
    }
  }

  const exportFilters = { ...filters };
  const dbExportUrl = buildExportUrl("db", exportFilters);
  const fileExportUrl = buildExportUrl("file", exportFilters);

  return (
    <PanelPage>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ShieldAlert className="h-6 w-6 text-red-300" />
          <div>
            <h1 className="text-2xl font-bold text-white">Observabilidade</h1>
            <p className="text-sm text-navy-100/50">
              Logs técnicos de erro do sistema — exclusivo de Administrador
              Master.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs text-navy-100/40">
          {lastUpdated && (
            <span>Atualizado às {lastUpdated.toLocaleTimeString("pt-BR")}</span>
          )}
          <button
            type="button"
            onClick={fetchLogs}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 font-medium text-navy-100/70 transition-colors hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar
          </button>
        </div>
      </div>

      {/* Cards de severidade */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            { key: "critical", label: "CRITICAL", value: counters.critical },
            { key: "error", label: "ERROR", value: counters.error },
            { key: "warn", label: "WARN", value: counters.warn },
          ] as const
        ).map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => toggleLevelCard(c.label)}
            className={`rounded-xl border p-4 text-left transition-colors ${
              filters.level === c.label
                ? "border-white/30 bg-white/10"
                : "border-white/10 bg-white/5 hover:bg-white/10"
            }`}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs text-navy-100/50">{c.label}</span>
              <LogLevelBadge level={c.label} />
            </div>
            <p className="text-2xl font-bold text-white">{c.value}</p>
          </button>
        ))}
        <div className="rounded-xl border border-white/10 bg-white/5 p-4">
          <span className="text-xs text-navy-100/50">TOTAL</span>
          <p className="mt-2 text-2xl font-bold text-white">{counters.total}</p>
        </div>
      </div>

      {/* Filtros */}
      <div className="mb-4 grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-white/5 p-4 sm:grid-cols-3 lg:grid-cols-6">
        <label className="flex flex-col gap-1 text-xs text-navy-100/50">
          De
          <input
            type="date"
            value={filters.from ?? ""}
            onChange={(e) => updateFilter("from", e.target.value)}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-navy-100/50">
          Até
          <input
            type="date"
            value={filters.to ?? ""}
            onChange={(e) => updateFilter("to", e.target.value)}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-navy-100/50">
          Level
          <select
            value={filters.level ?? ""}
            onChange={(e) =>
              updateFilter(
                "level",
                (e.target.value || undefined) as LogLevel | undefined,
              )
            }
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
          >
            <option value="" className="bg-navy-950">
              Todos
            </option>
            {LEVEL_OPTIONS.map((l) => (
              <option key={l} value={l} className="bg-navy-950">
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-navy-100/50">
          Scope
          <input
            type="text"
            value={filters.scope ?? ""}
            onChange={(e) => updateFilter("scope", e.target.value || undefined)}
            placeholder="ex.: api, next, cron"
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-navy-100/50">
          Action
          <input
            type="text"
            value={filters.action ?? ""}
            onChange={(e) =>
              updateFilter("action", e.target.value || undefined)
            }
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-navy-100/50">
          Request ID
          <input
            type="text"
            value={filters.requestId ?? ""}
            onChange={(e) =>
              updateFilter("requestId", e.target.value || undefined)
            }
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-navy-100/50 sm:col-span-3 lg:col-span-5">
          Mensagem contém
          <input
            type="text"
            value={filters.message ?? ""}
            onChange={(e) =>
              updateFilter("message", e.target.value || undefined)
            }
            placeholder="ex.: timeout, conexão recusada"
            className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none"
          />
        </label>
        <div className="flex items-end">
          <button
            type="button"
            onClick={clearFilters}
            className="w-full rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/60 transition-colors hover:text-white"
          >
            Limpar filtros
          </button>
        </div>
      </div>

      {/* Exportação */}
      <div className="mb-6 flex flex-col gap-2 rounded-xl border border-white/10 bg-white/5 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <a
            href={dbExportUrl}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar erros filtrados (banco)
          </a>
          <a
            href={fileExportUrl}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar log técnico completo (arquivo)
          </a>
        </div>
        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-navy-100/40">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
          Estes arquivos podem conter informações técnicas internas (rotas, IDs,
          mensagens de erro). Compartilhe apenas com pessoas autorizadas. O
          arquivo completo inclui também eventos INFO e é útil para investigação
          profunda ou envio a suporte técnico/IA.
        </p>
      </div>

      {/* Tabela */}
      <div className="overflow-hidden rounded-xl border border-white/10">
        {loading ? (
          <div className="p-8 text-center text-sm text-navy-100/40">
            Carregando...
          </div>
        ) : error ? (
          <div className="p-8 text-center">
            <p className="mb-3 text-sm text-red-300">
              Não foi possível carregar os logs.
            </p>
            <button
              type="button"
              onClick={fetchLogs}
              className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 hover:text-white"
            >
              Tentar novamente
            </button>
          </div>
        ) : logs.length === 0 ? (
          <div className="p-12 text-center">
            <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">
              Nenhum log encontrado para os filtros selecionados.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                <tr>
                  <th className="px-4 py-3 font-medium">Data/hora</th>
                  <th className="px-4 py-3 font-medium">Level</th>
                  <th className="px-4 py-3 font-medium">Scope</th>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">Mensagem</th>
                  <th className="px-4 py-3 font-medium">Path/Method</th>
                  <th className="px-4 py-3 font-medium">Request ID</th>
                  <th className="px-4 py-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr
                    key={log.id}
                    className="border-b border-white/5 transition-colors hover:bg-white/5"
                  >
                    <td className="whitespace-nowrap px-4 py-3 text-navy-100/60">
                      {new Date(log.createdAt).toLocaleString("pt-BR")}
                    </td>
                    <td className="px-4 py-3">
                      <LogLevelBadge level={log.level} />
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">{log.scope}</td>
                    <td className="px-4 py-3 text-navy-100/60">
                      {log.action ?? "—"}
                    </td>
                    <td className="max-w-[280px] truncate px-4 py-3 text-white">
                      {log.message}
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">
                      {log.path
                        ? `${log.method ?? ""} ${log.path}`.trim()
                        : "—"}
                    </td>
                    <td className="px-4 py-3">
                      {log.requestId ? (
                        <button
                          type="button"
                          onClick={() => copyRequestId(log.requestId!)}
                          title="Copiar requestId"
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-navy-100/50 transition-colors hover:text-white"
                        >
                          {copiedId === log.requestId ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {log.requestId.slice(0, 8)}…
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedLogId(log.id)}
                        className="rounded-lg border border-white/10 px-2.5 py-1 text-xs font-medium text-navy-100/70 transition-colors hover:text-white"
                      >
                        Ver detalhes
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Paginação */}
      {data && data.total > data.pageSize && (
        <div className="mt-4 flex items-center justify-between text-sm text-navy-100/50">
          <span>
            {data.total} log{data.total !== 1 ? "s" : ""}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="rounded-lg border border-white/10 p-1.5 disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span>
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-lg border border-white/10 p-1.5 disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {selectedLogId && (
        <LogDetailModal
          id={selectedLogId}
          onClose={() => setSelectedLogId(null)}
        />
      )}
    </PanelPage>
  );
}
