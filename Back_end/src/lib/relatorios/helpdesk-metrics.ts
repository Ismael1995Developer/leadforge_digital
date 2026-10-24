/**
 * Métricas PURAS do relatório de Help Desk (2E) — sem banco, testáveis.
 *
 * Regras fixadas aqui (e travadas nos testes):
 *  - SLA compara instantes com prazos JÁ calculados pelo calendário da
 *    empresa (`slaStartDueAt`, `reopenSlaDueAt`). Nada de `agora − início`.
 *  - SLA original (início do atendimento) e SLA da reabertura são números
 *    separados. O da reabertura é cumprido quando o NOVO parecer (o próximo
 *    pedido de confirmação) sai até `reopenSlaDueAt`.
 *  - "Sem resposta no prazo" NUNCA conta como aceite.
 *  - Avaliação ausente não é inferida: conta como "sem avaliação".
 */

export type SlaOutcome = "MET" | "BREACHED" | "RUNNING" | "OVERDUE" | "NO_SLA";

export type ReopenSlaOutcome = SlaOutcome | "CLOSED_BY_MANAGER";

/** SLA de início: o atendimento começou (Task iniciada) até o prazo? */
export function startSlaOutcome(
  t: { slaStartDueAt: Date | null; startedAt: Date | null; ended: boolean },
  now: Date,
): SlaOutcome {
  if (!t.slaStartDueAt) return "NO_SLA";
  if (t.startedAt) return t.startedAt <= t.slaStartDueAt ? "MET" : "BREACHED";
  // Encerrado/cancelado sem nunca iniciar: não há início para medir.
  if (t.ended) return "NO_SLA";
  return now > t.slaStartDueAt ? "OVERDUE" : "RUNNING";
}

/** SLA da reabertura (contestação): o novo parecer saiu até o prazo? */
export function reopenSlaOutcome(
  c: { reopenSlaDueAt: Date | null; managerDecision: string | null },
  nextRequestedAt: Date | null,
  now: Date,
): ReopenSlaOutcome {
  if (!c.reopenSlaDueAt) return "NO_SLA";
  if (nextRequestedAt)
    return nextRequestedAt <= c.reopenSlaDueAt ? "MET" : "BREACHED";
  if (c.managerDecision === "CLOSE") return "CLOSED_BY_MANAGER";
  return now > c.reopenSlaDueAt ? "OVERDUE" : "RUNNING";
}

export interface SlaSummary {
  met: number;
  breached: number;
  running: number;
  overdue: number;
  noSla: number;
  closedByManager: number;
  /** Prazo cumprido / (cumprido + estourado + vencido em aberto). */
  metPercent: number | null;
}

export function summarizeSla(
  outcomes: readonly ReopenSlaOutcome[],
): SlaSummary {
  const s: SlaSummary = {
    met: 0,
    breached: 0,
    running: 0,
    overdue: 0,
    noSla: 0,
    closedByManager: 0,
    metPercent: null,
  };
  for (const o of outcomes) {
    if (o === "MET") s.met += 1;
    else if (o === "BREACHED") s.breached += 1;
    else if (o === "RUNNING") s.running += 1;
    else if (o === "OVERDUE") s.overdue += 1;
    else if (o === "CLOSED_BY_MANAGER") s.closedByManager += 1;
    else s.noSla += 1;
  }
  const measured = s.met + s.breached + s.overdue;
  s.metPercent =
    measured > 0 ? Math.round((s.met / measured) * 1000) / 10 : null;
  return s;
}

export function isOutsideSla(o: ReopenSlaOutcome): boolean {
  return o === "BREACHED" || o === "OVERDUE";
}

export interface ClosureCycleFacts {
  closedAt: Date | null;
  closureReason: string | null;
  respondedAt: Date | null;
  contestReason: string | null;
  managerDecision: string | null;
  managerDecisionAt: Date | null;
}

export interface ClosureSummary {
  /** Confirmados pelo solicitante — o ÚNICO "aceite". */
  accepted: number;
  /** Encerrados por prazo sem manifestação — nunca aceite. */
  noResponse: number;
  managerClosed: number;
  contested: number;
  managerConfirmedReopen: number;
  /** Contestações / (aceites + contestações): só quem respondeu. */
  contestPercent: number | null;
}

function inRange(d: Date | null, gte: Date, lt: Date): boolean {
  return d !== null && d >= gte && d < lt;
}

export function summarizeClosures(
  cycles: readonly ClosureCycleFacts[],
  range: { gte: Date; lt: Date },
): ClosureSummary {
  const s: ClosureSummary = {
    accepted: 0,
    noResponse: 0,
    managerClosed: 0,
    contested: 0,
    managerConfirmedReopen: 0,
    contestPercent: null,
  };
  for (const c of cycles) {
    if (inRange(c.closedAt, range.gte, range.lt)) {
      if (c.closureReason === "REQUESTER_ACCEPTED") s.accepted += 1;
      else if (c.closureReason === "NO_REQUESTER_RESPONSE") s.noResponse += 1;
      else if (c.closureReason === "MANAGER_DECISION") s.managerClosed += 1;
    }
    if (
      c.contestReason !== null &&
      inRange(c.respondedAt, range.gte, range.lt)
    ) {
      s.contested += 1;
    }
    if (
      c.managerDecision === "CONFIRM_REOPEN" &&
      inRange(c.managerDecisionAt, range.gte, range.lt)
    ) {
      s.managerConfirmedReopen += 1;
    }
  }
  const responded = s.accepted + s.contested;
  s.contestPercent =
    responded > 0 ? Math.round((s.contested / responded) * 1000) / 10 : null;
  return s;
}

export interface RatingSummary {
  count: number;
  average: number | null;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
}

/** Só notas reais (1–5). Valor fora da escala é ignorado, nunca ajustado. */
export function summarizeRatings(
  ratings: readonly (number | null)[],
): RatingSummary {
  const distribution: RatingSummary["distribution"] = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };
  let sum = 0;
  let count = 0;
  for (const r of ratings) {
    if (r === null || !Number.isInteger(r) || r < 1 || r > 5) continue;
    distribution[r as 1 | 2 | 3 | 4 | 5] += 1;
    sum += r;
    count += 1;
  }
  return {
    count,
    average: count > 0 ? Math.round((sum / count) * 10) / 10 : null,
    distribution,
  };
}

/** Média e mediana de uma lista (minutos úteis); `null` quando vazia. */
export function avgAndMedian(values: readonly number[]): {
  average: number | null;
  median: number | null;
} {
  if (values.length === 0) return { average: null, median: null };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const average = sorted.reduce((s, v) => s + v, 0) / sorted.length;
  return { average: Math.round(average), median: Math.round(median) };
}
