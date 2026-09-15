"use client";

/**
 * Estados de carregamento dos relatórios (Fase C3): esqueleto na primeira
 * carga, erro com "Tentar novamente", e ao trocar filtro mantém os números
 * anteriores esmaecidos até chegarem os novos — nunca mostra zero provisório
 * que pareça dado real.
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

export function useReportData<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(Boolean(url));
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!url) return;
    let active = true;
    setLoading(true);
    setError(null);
    fetch(url)
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.report) {
          throw new Error(
            json?.error || "Não foi possível carregar o relatório.",
          );
        }
        return json.report as T;
      })
      .then((report) => {
        if (active) setData(report);
      })
      .catch((e: unknown) => {
        if (active) {
          setError(
            e instanceof Error && e.message
              ? e.message
              : "Não foi possível carregar o relatório.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [url, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, loading, error, reload };
}

/** Página da listagem que volta a 1 quando os filtros mudam — sem efeito
 *  extra (e sem uma requisição a mais com a página antiga). */
export function usePageForQuery(
  query: string,
): [number, (page: number) => void] {
  const [state, setState] = useState({ query, page: 1 });
  const page = state.query === query ? state.page : 1;
  const setPage = useCallback(
    (next: number) => setState({ query, page: next }),
    [query],
  );
  return [page, setPage];
}

export function ReportSkeleton() {
  return (
    <div
      className="space-y-4"
      aria-busy="true"
      aria-label="Carregando relatório"
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div
            key={i}
            className="h-20 animate-pulse rounded-xl border border-white/10 bg-white/5"
          />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-2xl border border-white/10 bg-white/5" />
    </div>
  );
}

export function ReportFrame({
  loading,
  error,
  hasData,
  onRetry,
  children,
}: {
  loading: boolean;
  error: string | null;
  hasData: boolean;
  onRetry: () => void;
  children: React.ReactNode;
}) {
  const retry = (
    <button
      type="button"
      onClick={onRetry}
      className="print-hide inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/10"
    >
      <RotateCcw className="h-3.5 w-3.5" />
      Tentar novamente
    </button>
  );

  if (!hasData) {
    if (error) {
      return (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-2xl border border-red-400/20 bg-red-500/5 p-5 text-sm text-red-200"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" />
            {error}
          </span>
          {retry}
        </div>
      );
    }
    return <ReportSkeleton />;
  }

  return (
    <div
      aria-busy={loading}
      className={`transition-opacity ${loading ? "opacity-60" : ""}`}
    >
      {error && (
        <div
          role="alert"
          className="print-hide mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/20 bg-amber-500/5 px-4 py-2 text-xs text-amber-200"
        >
          <span>
            {error} Os números abaixo são da última carga bem-sucedida.
          </span>
          {retry}
        </div>
      )}
      {children}
    </div>
  );
}

export function ReportSection({
  title,
  icon: Icon,
  action,
  children,
  className = "",
}: {
  title: string;
  icon?: React.ElementType;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`report-block rounded-2xl border border-white/10 bg-white/5 p-5 ${className}`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          {Icon && <Icon className="h-4 w-4 text-orange-300" />}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function ReportEmpty({ children }: { children: React.ReactNode }) {
  return (
    <p className="py-6 text-center text-xs text-navy-100/40">{children}</p>
  );
}
