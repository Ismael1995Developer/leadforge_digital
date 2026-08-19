/**
 * Classificação hora normal × hora extra (Fase 8.5) — função pura, sem
 * dependência de runtime/banco. Reaproveita `hmToMinutes` de `./schedule.ts`
 * (mesma regra de parsing "HH:MM" já usada pela auto-pausa do cronômetro).
 *
 * Cronômetro NUNCA é bloqueado pela jornada — isso já vale desde a Fase 8.2/
 * 8.3 (ver timer-context.tsx/offWindowReason). Este módulo só CLASSIFICA um
 * intervalo [startedAt, endedAt) já encerrado: quanto caiu dentro da janela
 * efetiva de trabalho (regular) e quanto ficou de fora (overtime — inclui
 * antes/depois do expediente, dia não trabalhado e tempo durante um break).
 *
 * Timezone: sem lib de fuso instalada no projeto (`date-fns` não inclui
 * conversão IANA; não há `date-fns-tz`/luxon/dayjs-tz). Em vez de adicionar
 * dependência, usamos só `Intl.DateTimeFormat` com `timeZone` explícito — a
 * ICU completa do Node (padrão desde a v13) resolve qualquer fuso IANA sem
 * depender do TZ do container/processo. `isValidIanaTimezone` (schedule.ts)
 * já segue o mesmo princípio.
 */

import { hmToMinutes } from "./schedule";
import type { WorkBreak, WorkScheduleDTO } from "./types";

/**
 * Fotografia mínima da jornada efetiva de um Space, gravada em
 * `TaskActiveSession.scheduleSnapshot` no Start de uma sessão HUMAN — ver
 * `startTimerSession`/`closeActiveSessionTx` em `lib/tarefas/repository.ts`.
 * Alterar a WorkSchedule enquanto o timer roda nunca reclassifica a sessão
 * já iniciada.
 */
export interface ScheduleSnapshot {
  workDays: number[]; // 0=domingo … 6=sábado, no fuso `timezone`
  workStart: string; // HH:MM local
  workEnd: string; // HH:MM local
  breaks: WorkBreak[];
  timezone: string; // IANA (ex.: "America/Sao_Paulo")
}

export function toScheduleSnapshot(s: WorkScheduleDTO): ScheduleSnapshot {
  return {
    workDays: s.workDays,
    workStart: s.workStart,
    workEnd: s.workEnd,
    breaks: s.breaks,
    timezone: s.timezone,
  };
}

/** Runtime guard leve — `scheduleSnapshot` é `Json?` no Prisma (`unknown` na leitura). */
export function isScheduleSnapshot(v: unknown): v is ScheduleSnapshot {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (
    Array.isArray(s.workDays) &&
    typeof s.workStart === "string" &&
    typeof s.workEnd === "string" &&
    Array.isArray(s.breaks) &&
    typeof s.timezone === "string"
  );
}

export interface HourClassification {
  regularSeconds: number;
  overtimeSeconds: number;
}

/**
 * Offset (ms) de `timeZone` no instante `instant`, como `local - utc`. Lê o
 * relógio de parede que `timeZone` mostraria em `instant` (via Intl) e compara
 * com o instante real — sem tabela de fusos embutida, sem depender do TZ do
 * processo.
 */
function getTimeZoneOffsetMs(instant: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = Object.fromEntries(
    dtf.formatToParts(instant).map((p) => [p.type, p.value]),
  );
  // hourCycle h23 pode devolver "24" pra meia-noite em alguns runtimes.
  const hour = parts.hour === "24" ? 0 : Number(parts.hour);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - instant.getTime();
}

/**
 * Instante UTC correspondente ao relógio de parede (ano/mês/dia +
 * minutos-desde-meia-noite) em `timeZone`. Aproximação padrão de 1 correção
 * (mesma técnica usada por bibliotecas de timezone sem tabela própria): o
 * erro só aparece dentro da própria janela de transição de horário de verão
 * (poucas horas, 1-2x/ano em fusos que ainda usam DST) — o Brasil não usa DST
 * desde 2019, então é exato pro fuso padrão da operação.
 */
function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  minutesOfDay: number,
  timeZone: string,
): Date {
  const hh = Math.floor(minutesOfDay / 60);
  const mm = minutesOfDay % 60;
  const guessUtcMs = Date.UTC(year, month - 1, day, hh, mm, 0);
  const offsetMs = getTimeZoneOffsetMs(new Date(guessUtcMs), timeZone);
  return new Date(guessUtcMs - offsetMs);
}

/** Data (ano/mês/dia) + dia da semana que `instant` representa em `timeZone`. */
function zonedDate(
  instant: Date,
  timeZone: string,
): { year: number; month: number; day: number; weekday: number } {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = Object.fromEntries(
    dtf.formatToParts(instant).map((p) => [p.type, p.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  // Dia da semana depende só do calendário (y/m/d), não do fuso em si —
  // tratar como meia-noite UTC pra derivar isso é seguro.
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, weekday };
}

/** Todo dia local (calendário de `timeZone`) tocado pelo intervalo [start, end). */
function localDaysInRange(
  start: Date,
  end: Date,
  timeZone: string,
): { year: number; month: number; day: number; weekday: number }[] {
  const first = zonedDate(start, timeZone);
  // [start, end) é meio-aberto — se `end` cair exatamente na virada do dia
  // local, não conta um dia a mais sem sessão nenhuma nele.
  const last = zonedDate(new Date(end.getTime() - 1), timeZone);

  const days: ReturnType<typeof zonedDate>[] = [];
  let cursor = Date.UTC(first.year, first.month - 1, first.day);
  const endCursor = Date.UTC(last.year, last.month - 1, last.day);
  // Sessão de cronômetro plausível não passa de ~1 ano; guarda de segurança
  // contra loop infinito por dado corrompido, não uma regra de negócio.
  let guard = 0;
  while (cursor <= endCursor && guard < 400) {
    const d = new Date(cursor);
    days.push({
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      weekday: d.getUTCDay(),
    });
    cursor += 24 * 60 * 60 * 1000;
    guard++;
  }
  return days;
}

/** Sobreposição (ms) entre [aStart,aEnd) e [bStart,bEnd). */
function overlapMs(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): number {
  const s = Math.max(aStart.getTime(), bStart.getTime());
  const e = Math.min(aEnd.getTime(), bEnd.getTime());
  return Math.max(0, e - s);
}

/** `[start,end)` menos cada intervalo de `cuts` (breaks já convertidos p/ UTC). */
function subtractIntervals(
  start: Date,
  end: Date,
  cuts: [Date, Date][],
): [Date, Date][] {
  let segments: [Date, Date][] = [[start, end]];
  for (const [cs, ce] of cuts) {
    const next: [Date, Date][] = [];
    for (const [s, e] of segments) {
      if (ce <= s || cs >= e) {
        next.push([s, e]); // sem sobreposição com o break
        continue;
      }
      if (cs > s) next.push([s, cs]);
      if (ce < e) next.push([ce, e]);
    }
    segments = next;
  }
  return segments;
}

/**
 * Classifica um intervalo HUMAN [startedAt, endedAt) contra a jornada
 * efetiva (`snapshot`) vigente NO MOMENTO DO START daquela sessão.
 *
 * regular = soma do tempo dentro das janelas efetivas de trabalho (dia útil,
 * entre workStart/workEnd, fora de qualquer break) que o intervalo cobre.
 * overtime = todo o restante (antes/depois do expediente, dia não
 * trabalhado, tempo durante um break) — sempre `seconds - regularSeconds`,
 * nunca calculado de forma independente (garante a soma por construção).
 */
export function classifyHumanSeconds(
  startedAt: Date,
  endedAt: Date,
  snapshot: ScheduleSnapshot,
): HourClassification {
  const totalSeconds = Math.max(
    0,
    Math.floor((endedAt.getTime() - startedAt.getTime()) / 1000),
  );
  if (totalSeconds === 0) return { regularSeconds: 0, overtimeSeconds: 0 };

  const workStartMin = hmToMinutes(snapshot.workStart);
  const workEndMin = hmToMinutes(snapshot.workEnd);
  const hasValidWindow =
    Number.isFinite(workStartMin) &&
    Number.isFinite(workEndMin) &&
    workEndMin > workStartMin;

  let regularMs = 0;
  if (hasValidWindow) {
    for (const day of localDaysInRange(startedAt, endedAt, snapshot.timezone)) {
      if (!snapshot.workDays.includes(day.weekday)) continue; // dia não trabalhado

      const winStart = zonedTimeToUtc(
        day.year,
        day.month,
        day.day,
        workStartMin,
        snapshot.timezone,
      );
      const winEnd = zonedTimeToUtc(
        day.year,
        day.month,
        day.day,
        workEndMin,
        snapshot.timezone,
      );

      const breakWindows: [Date, Date][] = snapshot.breaks
        .map((b): [Date, Date] | null => {
          const bs = hmToMinutes(b.start);
          const be = hmToMinutes(b.end);
          if (!Number.isFinite(bs) || !Number.isFinite(be) || be <= bs) {
            return null;
          }
          return [
            zonedTimeToUtc(day.year, day.month, day.day, bs, snapshot.timezone),
            zonedTimeToUtc(day.year, day.month, day.day, be, snapshot.timezone),
          ];
        })
        .filter((x): x is [Date, Date] => x !== null);

      for (const [a, b] of subtractIntervals(winStart, winEnd, breakWindows)) {
        regularMs += overlapMs(startedAt, endedAt, a, b);
      }
    }
  }

  const regularSeconds = Math.min(
    totalSeconds,
    Math.max(0, Math.round(regularMs / 1000)),
  );
  return { regularSeconds, overtimeSeconds: totalSeconds - regularSeconds };
}
