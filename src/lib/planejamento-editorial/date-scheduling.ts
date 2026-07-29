/**
 * Cálculo determinístico de datas disponíveis e agendamento dos itens do
 * planejamento sem IA (Etapa 6 do wizard). Pura, sem I/O — mesma entrada
 * sempre produz a mesma saída. Nunca usa `Math.random`.
 */

import type { EditorialPlanItemFormat } from "./types";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_TIME = "12:00";

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T00:00:00`);
}

function daysBetween(a: string, b: string): number {
  return Math.round(
    (parseIsoDate(b).getTime() - parseIsoDate(a).getTime()) / MS_PER_DAY,
  );
}

export interface AvailableDatesInput {
  periodStart: string; // yyyy-mm-dd
  periodEnd: string;
  blockedDates: string[];
  reservedDates: string[];
  allowWeekends: boolean;
  avoidedWeekdays: number[]; // 0=domingo … 6=sábado
}

/** Datas elegíveis do período, já excluindo bloqueadas/reservadas/fins de semana/dias evitados. Ordem ascendente. */
export function computeAvailableDates(input: AvailableDatesInput): string[] {
  const excluded = new Set([...input.blockedDates, ...input.reservedDates]);
  const avoided = new Set(input.avoidedWeekdays);
  const dates: string[] = [];

  const cursor = parseIsoDate(input.periodStart);
  const end = parseIsoDate(input.periodEnd);
  while (cursor.getTime() <= end.getTime()) {
    const iso = toIsoDate(cursor);
    const weekday = cursor.getDay();
    const isWeekend = weekday === 0 || weekday === 6;
    if (
      !excluded.has(iso) &&
      (input.allowWeekends || !isWeekend) &&
      !avoided.has(weekday)
    ) {
      dates.push(iso);
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

export interface DaySchedulingState {
  mainCount: number; // POST_FEED + CARROSSEL + REELS naquele dia
  hasPost: boolean; // POST_FEED ou CARROSSEL
  hasReel: boolean;
  hasStory: boolean;
}

export interface DateSchedulingRules {
  preferredWeekdays: number[];
  maxPerDay: number;
  minIntervalPostsDays: number;
  minIntervalReelsDays: number;
  allowStoryWithPost: boolean;
  allowReelWithPost: boolean;
  preferredTimes: string[];
}

const POST_FAMILY: readonly EditorialPlanItemFormat[] = [
  "POST_FEED",
  "CARROSSEL",
];
const MAIN_FORMATS: readonly EditorialPlanItemFormat[] = [
  "POST_FEED",
  "CARROSSEL",
  "REELS",
];

export interface ScheduleItemRequest {
  format: EditorialPlanItemFormat;
}

export interface ScheduledSlot {
  date: string;
  time: string;
}

export type ScheduleResult =
  | { ok: true; slots: ScheduledSlot[] }
  | { ok: false; scheduledCount: number; neededCount: number };

function isValidForDay(
  format: EditorialPlanItemFormat,
  day: DaySchedulingState,
  rules: DateSchedulingRules,
): boolean {
  const isPost = POST_FAMILY.includes(format);
  const isReel = format === "REELS";
  const isStory = format === "STORY";
  const isMain = MAIN_FORMATS.includes(format);

  if (isMain && day.mainCount >= rules.maxPerDay) return false;
  if (isStory && !rules.allowStoryWithPost && day.hasPost) return false;
  if (isPost && !rules.allowStoryWithPost && day.hasStory) return false;
  if (isPost && !rules.allowReelWithPost && day.hasReel) return false;
  if (isReel && !rules.allowReelWithPost && day.hasPost) return false;
  return true;
}

/**
 * Agenda os itens (na ordem já decidida por formato/pilar) nas datas
 * disponíveis, respeitando máximo por dia, intervalo mínimo entre Posts,
 * intervalo mínimo entre Reels, coexistência Story/Reel com Post e
 * distribuição uniforme. `preExisting` são dias já ocupados por datas sazonais
 * fixadas. Se não houver combinação válida para algum item, devolve
 * `ok:false` com quantos foram agendados — o motor decide então mostrar o
 * conflito em vez de salvar parcialmente.
 */
export function scheduleDates(
  requests: ScheduleItemRequest[],
  availableDates: string[],
  preExisting: Map<string, DaySchedulingState>,
  rules: DateSchedulingRules,
  evenDistribution: boolean,
): ScheduleResult {
  const daySchedule = new Map<string, DaySchedulingState>();
  for (const [date, state] of preExisting) daySchedule.set(date, { ...state });

  const emptyDay = (): DaySchedulingState => ({
    mainCount: 0,
    hasPost: false,
    hasReel: false,
    hasStory: false,
  });

  let lastPostDate: string | null = null;
  let lastReelDate: string | null = null;
  const slots: ScheduledSlot[] = [];
  const total = requests.length;
  let cursorIndex = 0; // ponteiro monotônico — nunca anda pra trás

  const hasPreferredWeekday = rules.preferredWeekdays.length > 0;
  const preferredSet = new Set(rules.preferredWeekdays);

  for (let i = 0; i < total; i++) {
    const { format } = requests[i]!;
    const isPost = POST_FAMILY.includes(format);
    const isReel = format === "REELS";

    const targetIndex = evenDistribution
      ? Math.floor((i * availableDates.length) / total)
      : cursorIndex;
    const searchFrom = Math.max(cursorIndex, targetIndex);

    const dateIsValid = (idx: number): boolean => {
      const date = availableDates[idx]!;
      const day = daySchedule.get(date) ?? emptyDay();
      if (!isValidForDay(format, day, rules)) return false;
      if (
        isPost &&
        lastPostDate &&
        daysBetween(lastPostDate, date) < rules.minIntervalPostsDays
      ) {
        return false;
      }
      if (
        isReel &&
        lastReelDate &&
        daysBetween(lastReelDate, date) < rules.minIntervalReelsDays
      ) {
        return false;
      }
      return true;
    };

    let foundIdx: number | null = null;
    // 1ª passada: só dias preferidos (se houver preferência configurada).
    if (hasPreferredWeekday) {
      for (let idx = searchFrom; idx < availableDates.length; idx++) {
        const weekday = parseIsoDate(availableDates[idx]!).getDay();
        if (preferredSet.has(weekday) && dateIsValid(idx)) {
          foundIdx = idx;
          break;
        }
      }
    }
    // 2ª passada: qualquer dia elegível.
    if (foundIdx === null) {
      for (let idx = searchFrom; idx < availableDates.length; idx++) {
        if (dateIsValid(idx)) {
          foundIdx = idx;
          break;
        }
      }
    }

    if (foundIdx === null) {
      return { ok: false, scheduledCount: i, neededCount: total };
    }

    const date = availableDates[foundIdx]!;
    const day = daySchedule.get(date) ?? emptyDay();
    if (MAIN_FORMATS.includes(format)) day.mainCount += 1;
    if (isPost) day.hasPost = true;
    if (isReel) day.hasReel = true;
    if (format === "STORY") day.hasStory = true;
    daySchedule.set(date, day);
    if (isPost) lastPostDate = date;
    if (isReel) lastReelDate = date;
    cursorIndex = foundIdx + 1;

    const time =
      rules.preferredTimes.length > 0
        ? rules.preferredTimes[i % rules.preferredTimes.length]!
        : DEFAULT_TIME;
    slots.push({ date, time });
  }

  return { ok: true, slots };
}
