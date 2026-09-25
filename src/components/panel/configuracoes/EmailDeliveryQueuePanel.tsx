"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";

type QueueItem = {
  id: string;
  eventKey: string;
  eventLabel: string;
  status: string;
  statusLabel: string;
  scheduledFor: string;
  eventOccurredAt: string;
  sentAt: string | null;
  attempts: number;
  lastError: string | null;
};

function fmt(iso: string): string {
  try {
    return new Date(iso).toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

/**
 * Observabilidade mínima da fila de e-mails externos adiados ao expediente.
 */
export function EmailDeliveryQueuePanel() {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/configuracoes/email/fila");
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Não foi possível carregar a fila.");
      }
      setItems((json.items ?? []) as QueueItem[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao carregar a fila.");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="rounded-xl border border-white/10 bg-navy-900/40 p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">
            Fila — horário comercial
          </h3>
          <p className="mt-0.5 text-xs text-navy-100/50">
            E-mails automáticos ao cliente aguardando o expediente da empresa.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-navy-100/70 hover:border-white/20 hover:text-white disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          Atualizar
        </button>
      </div>

      {error && <p className="mb-2 text-xs text-red-400">{error}</p>}

      {!loading && items.length === 0 && !error ? (
        <p className="text-xs text-navy-100/40">
          Nenhum item na fila deste Space.
        </p>
      ) : null}

      {items.length > 0 ? (
        <ul className="divide-y divide-white/5 rounded-lg border border-white/5">
          {items.map((row) => (
            <li
              key={row.id}
              className="flex flex-col gap-1 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-white">
                  {row.eventLabel}
                  <span className="ml-2 font-normal text-navy-100/40">
                    {row.eventKey}
                  </span>
                </p>
                <p className="text-navy-100/50">
                  Evento: {fmt(row.eventOccurredAt)}
                  {row.sentAt ? ` · Enviado: ${fmt(row.sentAt)}` : null}
                  {row.lastError ? ` · ${row.lastError}` : null}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-navy-100/80">{row.statusLabel}</p>
                {row.status === "WAITING" || row.status === "PROCESSING" ? (
                  <p className="text-navy-100/45">
                    Agendado: {fmt(row.scheduledFor)}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
