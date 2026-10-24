/**
 * Recorrência de atividade (CRM Fase 4, §9; calendário real — Fase 9) —
 * dias/semanas/mês, distinto do motor de meses (addMonths/monthsForCadence,
 * Back_end/src/lib/shared/recurrence.ts) usado por Financeiro/Contratos: aquele
 * trabalha em CADÊNCIAS de fatura (mensal/trimestral/semestral/anual, sem
 * DAILY/WEEKLY/BIWEEKLY) e não precisa preservar horário. Puro, sem I/O —
 * client-safe (o formulário reusa pra mostrar a prévia da próxima ocorrência
 * antes do round-trip ao servidor, mesmo padrão de splitProposalAmounts em
 * lib/propostas/status.ts).
 */

import type { TaskRecurrence } from "@prisma/client";

const DAYS_FOR_CADENCE: Record<Exclude<TaskRecurrence, "MONTHLY">, number> = {
  DAILY: 1,
  WEEKLY: 7,
  BIWEEKLY: 14,
};

/**
 * Próxima data da série a partir de `fromDate` (a ocorrência anterior),
 * ancorada em `baseDate` — a configuração ORIGINAL da recorrência, imutável
 * (ver Task.recurrenceBaseDate no schema).
 *
 * DAILY/WEEKLY/BIWEEKLY: soma dias inteiros em `fromDate`. Como 7 e 14 são
 * múltiplos de 7, o dia da semana nunca muda sozinho — e como só o
 * componente de DIA é alterado (setUTCDate), o horário também nunca muda.
 * Preserva dia da semana + horário automaticamente, sem depender de quando
 * a tarefa foi de fato concluída (`fromDate` é o `dueDate` configurado da
 * ocorrência anterior, nunca `completedAt`).
 *
 * MONTHLY: calendário real (15/08 → 15/09 → 15/10), não "+30 dias" — mês
 * seguinte a partir de `fromDate`, mas o DIA vem de `baseDate` (nunca de
 * `fromDate`), clampado ao último dia do mês alvo quando necessário. Isso é
 * o que evita a recorrência "derivar": se `fromDate` já está clampado (ex.:
 * configurado pro dia 31, mas a ocorrência de fevereiro caiu no dia 28), o
 * mês seguinte volta a mirar o dia 31 — não fica preso em 28 para sempre.
 *
 * Horário sempre vem de `baseDate` nas duas frentes — reconciliação
 * defensiva mesmo quando `fromDate` já deveria estar correto.
 */
export function addTaskRecurrence(
  fromDate: Date,
  cadence: TaskRecurrence,
  baseDate?: Date | null,
): Date {
  const anchor = baseDate ?? fromDate;
  let next: Date;
  if (cadence === "MONTHLY") {
    const year = fromDate.getUTCFullYear();
    const targetMonth = fromDate.getUTCMonth() + 1;
    const lastDayOfTargetMonth = new Date(
      Date.UTC(year, targetMonth + 1, 0),
    ).getUTCDate();
    const day = Math.min(anchor.getUTCDate(), lastDayOfTargetMonth);
    next = new Date(Date.UTC(year, targetMonth, day));
  } else {
    next = new Date(fromDate);
    next.setUTCDate(next.getUTCDate() + DAYS_FOR_CADENCE[cadence]);
  }
  next.setUTCHours(
    anchor.getUTCHours(),
    anchor.getUTCMinutes(),
    anchor.getUTCSeconds(),
    anchor.getUTCMilliseconds(),
  );
  return next;
}

const WEEKDAY_LABELS_PT = [
  "domingo",
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
];

function timeLabel(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

/**
 * Texto PT-BR legível de "dia/horário aplicável" a partir da âncora da
 * recorrência — usado pelo formulário (Fase 9, §6) para deixar claro QUANDO
 * a rotina se repete, sem o usuário precisar decifrar `dueDate` cru.
 */
export function describeTaskRecurrence(
  cadence: TaskRecurrence,
  baseDate: Date,
): string {
  const time = timeLabel(baseDate);
  switch (cadence) {
    case "DAILY":
      return `Diariamente, ${time}`;
    case "WEEKLY":
      return `Toda ${WEEKDAY_LABELS_PT[baseDate.getUTCDay()]}, ${time}`;
    case "BIWEEKLY":
      return `A cada 2 semanas (${WEEKDAY_LABELS_PT[baseDate.getUTCDay()]}), ${time}`;
    case "MONTHLY":
      return `Todo dia ${baseDate.getUTCDate()}, ${time}`;
  }
}
