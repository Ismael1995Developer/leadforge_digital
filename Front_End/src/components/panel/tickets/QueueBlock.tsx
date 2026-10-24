"use client";

/**
 * Bloco "Fila e SLA" do detalhe do chamado — 2C, etapa 9
 * (`docs/tickets-2c-fila-sla.md`, seções 3.1–3.3, 3.6).
 *
 * Só exibe o que `getTicketQueueBlock` (etapa 6) já decidiu — posição,
 * classe, prazo, previsão e o estado do relógio. Nenhum número é
 * recalculado aqui: nunca soma hora útil, nunca decide risco. `NO_SLA`
 * nunca mostra data (ver `SlaBadge`).
 */

import { AlertTriangle, ListOrdered } from "lucide-react";
import type { TicketQueueBlockDTO } from "@backend/lib/tickets/types";
import { SlaBadge } from "./SlaBadge";

const SLA_CLASS_LABELS: Record<"STANDARD" | "URGENT", string> = {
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

export function QueueBlock({
  block,
  estimatedMinutes,
}: {
  block: TicketQueueBlockDTO;
  /** Estimativa do PRÓPRIO chamado (`Ticket.estimatedMinutes`) — sem ela, a
   *  previsão de quem vem depois assume 0 minuto (convenção do motor de
   *  simulação), o que deixa a fila mais otimista do que a realidade. */
  estimatedMinutes: number | null;
}) {
  const semEstimativa = estimatedMinutes == null;

  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
          <ListOrdered className="h-3.5 w-3.5" />
          Fila e SLA
        </p>
        <SlaBadge
          clockState={block.clockState}
          slaStartDueAt={block.slaStartDueAt}
          queueEnteredAt={block.queueEnteredAt}
          blockReason={block.blockReason}
        />
      </div>

      {block.inQueue ? (
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div>
            <p className="text-[11px] text-navy-100/40">Posição na fila</p>
            <p className="font-semibold text-white">
              {block.position === null
                ? "Não disponível nesta leitura"
                : `${block.position}º`}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-navy-100/40">Classe</p>
            <p className="font-semibold text-white">
              {block.slaClass ? SLA_CLASS_LABELS[block.slaClass] : "—"}
            </p>
          </div>
          {block.predictedStartAt && (
            <div>
              <p className="text-[11px] text-navy-100/40">Previsão de início</p>
              <p className="font-semibold text-white">
                {fmtDateTime(block.predictedStartAt)}
              </p>
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-navy-100/60">
          {block.clockState === "MET" || block.clockState === "MISSED"
            ? "Atendimento já iniciado."
            : "Este chamado não está na fila no momento."}
        </p>
      )}

      {block.inQueue && block.predictedStartAt && (
        <p className="mt-3 text-[11px] text-navy-100/40">
          Previsão estimada pela fila atual; pode mudar com novas prioridades.
          Não é um prazo garantido.
        </p>
      )}

      {block.inQueue && block.position === null && (
        <p className="mt-3 text-[11px] text-amber-200">
          O chamado está na fila, mas ficou além do limite de 300 itens desta
          leitura; posição e previsão não foram inventadas.
        </p>
      )}

      {block.inQueue && block.predictionIncomplete && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
          <p className="text-[11px] text-amber-200">
            Esta previsão usa estimativas incompletas e pode estar otimista.
          </p>
        </div>
      )}

      {block.inQueue && semEstimativa && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
          <p className="text-[11px] text-amber-200">
            Este chamado não tem estimativa de tempo — a previsão de quem vem
            depois dele na fila pode ficar otimista.
          </p>
        </div>
      )}
    </div>
  );
}
