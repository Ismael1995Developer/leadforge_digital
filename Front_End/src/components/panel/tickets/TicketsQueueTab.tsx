"use client";

/**
 * Aba Fila — 2C, etapa 9 (`docs/tickets-2c-fila-sla.md`, seções 3.1–3.3,
 * 3.6). Lê `GET /api/painel/tickets/fila` (etapa 6) — nenhuma posição,
 * classe, prazo ou previsão é recalculada aqui; a tela só ordena a mesma
 * lista que o servidor já devolveu ordenada.
 *
 * **Estimativa incompleta (seção 3.3).** A API informa
 * `predictionIncomplete`, inclusive quando a lacuna está numa frente já em
 * atendimento. A interface só sinaliza o resultado; não reconstrói a
 * simulação nem inventa duração.
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ListOrdered, RefreshCw } from "lucide-react";
import { PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import type { Priority } from "@backend/lib/tarefas/types";
import type { QueueClockState, SlaClass } from "@backend/lib/tickets/queue";
import { SlaBadge } from "./SlaBadge";

interface TicketQueueItem {
  id: string;
  code: string;
  subject: string | null;
  priority: Priority;
  position: number;
  slaClass: SlaClass | null;
  queueEnteredAt: string;
  slaStartDueAt: string | null;
  clockState: QueueClockState;
  predictedStartAt: string;
  predictionIncomplete: boolean;
  estimatedMinutes: number | null;
}

const SLA_CLASS_LABELS: Record<SlaClass, string> = {
  STANDARD: "Padrão",
  URGENT: "Urgente",
};

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function TicketsQueueTab({
  onSelect,
}: {
  /** Abre o detalhe do chamado (mesmo modal da aba Chamados). */
  onSelect: (id: string) => void;
}) {
  const [items, setItems] = useState<TicketQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch("/api/painel/tickets/fila")
      .then((r) => (r.ok ? r.json() : Promise.reject(r)))
      .then((j) => setItems(j.items ?? []))
      .catch(() => setError("Não foi possível carregar a fila."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-xs text-navy-100/50">
          Ordem calculada na leitura — urgência, prioridade, sinal do
          solicitante e chegada, nessa ordem (seção 3.2). Previsão estimada pela
          fila atual; pode mudar com novas prioridades. Não é um prazo
          garantido.
        </p>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
          />
          Atualizar
        </button>
      </div>

      {error && (
        <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-white/10">
        {loading ? (
          <div className="p-8 text-center text-sm text-navy-100/40">
            Carregando…
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center">
            <ListOrdered className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">Fila vazia.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                <tr>
                  <th className="px-4 py-3 font-medium">#</th>
                  <th className="px-4 py-3 font-medium">Código</th>
                  <th className="px-4 py-3 font-medium">Prioridade</th>
                  <th className="px-4 py-3 font-medium">Classe</th>
                  <th className="px-4 py-3 font-medium">Previsão de início</th>
                  <th className="px-4 py-3 font-medium">SLA</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  return (
                    <tr
                      key={item.id}
                      onClick={() => onSelect(item.id)}
                      className="cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5"
                    >
                      <td className="px-4 py-3 font-semibold text-white">
                        {item.position}º
                      </td>
                      <td className="px-4 py-3">
                        <span className="block font-semibold text-white">
                          {item.code}
                        </span>
                        {item.subject && (
                          <span className="block truncate text-[11px] text-navy-100/40">
                            {item.subject}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-navy-100/70">
                        {PRIORITY_LABELS[item.priority]}
                      </td>
                      <td className="px-4 py-3 text-navy-100/70">
                        {item.slaClass ? SLA_CLASS_LABELS[item.slaClass] : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-navy-100/70">
                          {fmtDateTime(item.predictedStartAt)}
                        </span>
                        {item.predictionIncomplete && (
                          <span
                            className="ml-1.5 inline-flex items-center"
                            title="Algum chamado até esta posição (inclusive) não tem estimativa de tempo — a previsão pode estar otimista."
                          >
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <SlaBadge
                          clockState={item.clockState}
                          slaStartDueAt={item.slaStartDueAt}
                          queueEnteredAt={item.queueEnteredAt}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
