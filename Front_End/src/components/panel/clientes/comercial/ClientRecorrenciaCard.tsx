"use client";

/**
 * Recorrência do cliente SaaS na ficha (PR 4C.2): status, periodicidade,
 * valor atual, próxima cobrança e última paga. Os dados vêm da série de
 * Invoices (`GET /api/painel/clientes/[id]/recorrencia`) — nunca do Deal, e a
 * tela não decide nada: só mostra o que o servidor calculou.
 *
 * Sem série e sem motivo para explicar (cliente fora do ciclo), não renderiza.
 */

import { useEffect, useState } from "react";
import type {
  ClientRecurrenceStatus,
  ClientRecurrenceView,
} from "@backend/lib/ciclo-vida/recorrencia-view";
import { brl, fmtDate } from "@backend/lib/financeiro/format";

const STATUS_LABEL: Record<ClientRecurrenceStatus, string> = {
  ACTIVE: "Ativa",
  PAUSED: "Pausada",
  CANCELLED: "Cancelada",
  NONE: "Sem recorrência",
};

const STATUS_TONE: Record<ClientRecurrenceStatus, string> = {
  ACTIVE: "bg-emerald-500/15 text-emerald-200",
  PAUSED: "bg-amber-500/15 text-amber-200",
  CANCELLED: "bg-white/10 text-navy-100/60",
  NONE: "bg-white/10 text-navy-100/60",
};

const CADENCE_LABEL = { MONTHLY: "Mensal", YEARLY: "Anual" } as const;

export function ClientRecorrenciaCard({ clientId }: { clientId: string }) {
  const [view, setView] = useState<ClientRecurrenceView | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/painel/clientes/${clientId}/recorrencia`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled) return;
        if (json?.recurrence) setView(json.recurrence);
        else setFailed(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  // Falha de carga não pode atrapalhar a lista de faturas logo abaixo.
  if (failed || !view) return null;
  if (view.status === "NONE" && !view.explanation) return null;

  return (
    <section
      aria-label="Recorrência"
      className="mb-4 space-y-3 rounded-xl border border-white/10 bg-white/5 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-white">Recorrência</h4>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_TONE[view.status]}`}
        >
          {STATUS_LABEL[view.status]}
        </span>
      </div>

      {view.status !== "NONE" && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
          <div>
            <dt className="text-navy-100/45">Periodicidade</dt>
            <dd className="text-white">
              {view.cadence ? CADENCE_LABEL[view.cadence] : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-navy-100/45">Valor atual</dt>
            <dd className="text-white">
              {view.currentAmount !== null
                ? brl.format(view.currentAmount)
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-navy-100/45">Próxima cobrança</dt>
            <dd
              className={
                view.nextCharge?.overdue ? "text-red-300" : "text-white"
              }
            >
              {view.nextCharge
                ? `${fmtDate(view.nextCharge.dueDate)} · ${brl.format(view.nextCharge.amount)}`
                : view.nextPlanned
                  ? `${fmtDate(view.nextPlanned.dueDate)} · ${brl.format(view.nextPlanned.amount)} (gerada a partir de ${fmtDate(view.nextPlanned.opensOn)})`
                  : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-navy-100/45">Última paga</dt>
            <dd className="text-white">
              {view.lastPaid
                ? `${fmtDate(view.lastPaid.paidAt ?? view.lastPaid.dueDate)} · ${brl.format(view.lastPaid.amount)}`
                : "—"}
            </dd>
          </div>
        </dl>
      )}

      {view.explanation && (
        <p className="text-xs text-navy-100/60">{view.explanation}</p>
      )}
    </section>
  );
}
