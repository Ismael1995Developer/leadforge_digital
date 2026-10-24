"use client";

/**
 * Selo do relógio de início da Fila e SLA — 2C, etapa 9
 * (`docs/tickets-2c-fila-sla.md`, seção 3.6).
 *
 * Puramente apresentacional: só formata o que o servidor já decidiu
 * (`clockState` + as datas ISO do bloco/item da fila). Nunca soma hora,
 * calcula risco nem decide o estado aqui — isso é `resolveQueueClockState`
 * (`lib/tickets/queue.ts`), do lado do servidor. `NO_SLA` nunca mostra uma
 * data, mesmo que `slaStartDueAt` viesse preenchido por engano — a checagem
 * é pelo PRÓPRIO estado, não pela presença do campo.
 */

import type { QueueClockState } from "@backend/lib/tickets/queue";

const STYLES: Record<QueueClockState, string> = {
  BLOCKED: "bg-white/10 text-navy-100/50",
  SCHEDULED: "bg-sky-500/15 text-sky-300",
  NO_SLA: "bg-white/10 text-navy-100/50",
  ON_TIME: "bg-emerald-500/15 text-emerald-300",
  AT_RISK: "bg-amber-500/15 text-amber-300",
  BREACHED: "bg-red-500/15 text-red-300",
  MET: "bg-emerald-500/15 text-emerald-300",
  MISSED: "bg-red-500/15 text-red-300",
};

/** Data e hora, no fuso de quem opera o painel — a equipe vê hora (seção
 *  3.3: "para a equipe: data e hora"; só o e-mail ao solicitante omite). */
function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });
}

export interface SlaBadgeInfo {
  clockState: QueueClockState;
  /** `null` = sem SLA (legado, D16, ou calendário indisponível). Nunca
   *  inventado — `NO_SLA` ignora este campo mesmo se vier preenchido. */
  slaStartDueAt?: string | null;
  /** Só relevante em `SCHEDULED` (entrada futura, adiado). */
  queueEnteredAt?: string | null;
  /** Motivo humano do bloqueio — só existe com `clockState === "BLOCKED"`. */
  blockReason?: string | null;
}

/** O texto do selo — exportado à parte para o teste conferir sem precisar
 *  renderizar o componente inteiro. */
export function slaBadgeLabel(info: SlaBadgeInfo): string {
  const { clockState, slaStartDueAt, queueEnteredAt, blockReason } = info;
  switch (clockState) {
    case "BLOCKED":
      return blockReason || "Bloqueado";
    case "SCHEDULED":
      return queueEnteredAt
        ? `Entra na fila em ${fmtDate(queueEnteredAt)}`
        : "Entra na fila em breve";
    case "NO_SLA":
      // Nunca lê `slaStartDueAt` aqui — de propósito (ver o cabeçalho).
      return "Sem SLA (anterior à fila)";
    case "ON_TIME":
      return slaStartDueAt
        ? `No prazo — iniciar até ${fmtDateTime(slaStartDueAt)}`
        : "No prazo";
    case "AT_RISK":
      return slaStartDueAt
        ? `Em risco — prazo ${fmtDateTime(slaStartDueAt)}`
        : "Em risco";
    case "BREACHED":
      return slaStartDueAt
        ? `Atrasado — prazo era ${fmtDateTime(slaStartDueAt)}`
        : "Atrasado";
    case "MET":
      return "Iniciado no prazo";
    case "MISSED":
      return slaStartDueAt
        ? `Iniciado com atraso — prazo era ${fmtDateTime(slaStartDueAt)}`
        : "Iniciado com atraso";
  }
}

export function SlaBadge(info: SlaBadgeInfo) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${STYLES[info.clockState]}`}
    >
      {slaBadgeLabel(info)}
    </span>
  );
}
