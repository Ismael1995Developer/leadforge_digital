/**
 * Lógica pura de jornada de trabalho — compartilhada entre cliente (auto-pausa
 * do cronômetro) e servidor (defaults). Sem dependências de runtime.
 */

import type { SpaceId } from "@backend/lib/spaces/config";
import type { WorkScheduleDTO, WorkBreak } from "./types";

export const DAY_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/**
 * Valor inicial pros registros de hoje (operação brasileira) — não é regra
 * fixa de código: cada WorkSchedule tem seu próprio `timezone` configurável
 * (IANA), este é só o ponto de partida ao criar uma jornada nova/backfill.
 */
export const DEFAULT_TIMEZONE = "America/Sao_Paulo";

/**
 * Jornada padrão (seg–sex, 08:00–18:00, almoço 12:00–13:00) — usada como
 * ponto de partida ao abrir o modal de Horário pela 1ª vez E como fallback de
 * `getSchedule()` quando o usuário não tem configuração NESTE espaço (Fase
 * 8.4: jornada é por userId+space — nunca herda silenciosamente a de outro
 * espaço). `autoPause` começa DESLIGADA de propósito: é opt-in (o usuário
 * liga quando de fato configura seu horário) — se viesse ligada por padrão,
 * qualquer um trabalhando fora da janela genérica 8h-18h (ex.: de madrugada)
 * teria o cronômetro interrompido em ~1s sem nunca ter visto/escolhido essa
 * tela. Nesta fase isso já não bloqueia mais o cronômetro (só o aviso
 * informativo `offReason`) — ver timer-context.tsx.
 */
export function defaultSchedule(
  userId: string,
  space: SpaceId,
): WorkScheduleDTO {
  return {
    userId,
    space,
    timezone: DEFAULT_TIMEZONE,
    workDays: [1, 2, 3, 4, 5],
    workStart: "08:00",
    workEnd: "18:00",
    breaks: [{ start: "12:00", end: "13:00", label: "Almoço" }],
    autoPause: false,
    autoCloseAtEnd: true,
    // Sem meta semanal por padrão (Fase 9.2) — só passa a existir quando
    // alguém configura pelo painel, ou quando o backfill consegue derivar
    // com segurança da grade diária já configurada.
    weeklyTargetMinutes: null,
  };
}

/**
 * Minutos semanais efetivos da GRADE DIÁRIA atual (workDays × janela menos
 * breaks) — inteiro, sem float. Só usado para SUGERIR/backfillar
 * `weeklyTargetMinutes` quando ainda não configurado (Fase 9.2); nunca
 * recalculado automaticamente depois — grade e meta semanal são editadas
 * separadamente, por decisão de produto. Retorna null quando a grade não é
 * válida o suficiente pra derivar sem inventar valor (sem dia de trabalho,
 * horário inválido/invertido, ou os breaks consomem o expediente inteiro).
 */
export function deriveWeeklyTargetMinutesFromGrid(s: {
  workDays: number[];
  workStart: string;
  workEnd: string;
  breaks: WorkBreak[];
}): number | null {
  if (s.workDays.length === 0) return null;

  const start = hmToMinutes(s.workStart);
  const end = hmToMinutes(s.workEnd);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return null;

  let breakMinutes = 0;
  for (const b of sanitizeBreaks(s.breaks)) {
    const bs = Math.max(start, hmToMinutes(b.start));
    const be = Math.min(end, hmToMinutes(b.end));
    if (be > bs) breakMinutes += be - bs;
  }

  const dailyMinutes = end - start - breakMinutes;
  if (dailyMinutes <= 0) return null; // breaks consomem o expediente inteiro

  return dailyMinutes * s.workDays.length;
}

/** IANA válido? (`Intl.DateTimeFormat` lança `RangeError` pra fuso desconhecido). */
export function isValidIanaTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "HH:MM" → minutos desde a meia-noite (NaN se inválido). */
export function hmToMinutes(hm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm);
  if (!m) return NaN;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Minutos desde a meia-noite de uma data (hora local). */
function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

/**
 * Está dentro do expediente neste instante? (dia útil, entre início e fim, e
 * fora de qualquer intervalo). Usado para decidir a auto-pausa do cronômetro.
 */
export function isWithinWorkWindow(now: Date, s: WorkScheduleDTO): boolean {
  if (!s.workDays.includes(now.getDay())) return false;

  const cur = minutesOfDay(now);
  const start = hmToMinutes(s.workStart);
  const end = hmToMinutes(s.workEnd);
  if (Number.isNaN(start) || Number.isNaN(end)) return true; // sem horário válido → não interfere
  if (cur < start || cur >= end) return false;

  for (const b of s.breaks) {
    const bs = hmToMinutes(b.start);
    const be = hmToMinutes(b.end);
    if (Number.isNaN(bs) || Number.isNaN(be)) continue;
    if (cur >= bs && cur < be) return false; // dentro de um intervalo
  }
  return true;
}

/**
 * Fim do expediente (Date local) do dia em que `start` ocorre — usado para
 * limitar uma sessão de cronômetro que ficou aberta além do expediente.
 * Retorna null se o dia de `start` não for dia de trabalho ou o horário for
 * inválido (nesses casos, não há o que limitar).
 */
export function shiftEndForDay(start: Date, s: WorkScheduleDTO): Date | null {
  if (!s.workDays.includes(start.getDay())) return null;
  const end = hmToMinutes(s.workEnd);
  if (Number.isNaN(end)) return null;
  const d = new Date(start);
  d.setHours(Math.floor(end / 60), end % 60, 0, 0);
  return d;
}

/** Motivo legível de por que está fora do expediente (para o aviso da UI). */
export function offWindowReason(now: Date, s: WorkScheduleDTO): string | null {
  if (isWithinWorkWindow(now, s)) return null;
  if (!s.workDays.includes(now.getDay())) return "Fora do dia de trabalho";

  const cur = minutesOfDay(now);
  for (const b of s.breaks) {
    const bs = hmToMinutes(b.start);
    const be = hmToMinutes(b.end);
    if (!Number.isNaN(bs) && !Number.isNaN(be) && cur >= bs && cur < be) {
      return b.label || "Intervalo";
    }
  }
  const end = hmToMinutes(s.workEnd);
  if (!Number.isNaN(end) && cur >= end) return "Após o expediente";
  return "Fora do expediente";
}

/** Normaliza/ordena os intervalos (descarta os malformados). */
export function sanitizeBreaks(breaks: WorkBreak[]): WorkBreak[] {
  return breaks
    .filter(
      (b) =>
        !Number.isNaN(hmToMinutes(b.start)) &&
        !Number.isNaN(hmToMinutes(b.end)),
    )
    .sort((a, b) => hmToMinutes(a.start) - hmToMinutes(b.start));
}
