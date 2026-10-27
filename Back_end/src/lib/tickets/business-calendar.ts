/**
 * Motor de calendário útil da EMPRESA — 2C, etapa 1 (`docs/tickets-2c-fila-sla.md`).
 *
 * Puro e determinístico: recebe a janela, os feriados e as exceções como
 * parâmetro — nunca lê `CompanyInfo` nem qualquer coisa do Prisma. Quem chama
 * (etapa 3) busca a janela do horário de funcionamento da empresa e as
 * exceções, e repassa aqui. Isso mantém o módulo testável sem banco e sem
 * `Date.now()` implícito.
 *
 * NUNCA lê `WorkSchedule` (jornada por colaborador) nem `TicketApproverConfig`
 * (janela do aprovador, escalonamento de 48h da 2B) — decisão do proprietário
 * (2026-09-22): a referência do SLA é só o horário de funcionamento da
 * empresa. Os dois ficam calendários independentes, de propósito (ver B9 em
 * `docs/tickets-2c-fila-sla.md`).
 *
 * `BusinessWindow` aqui tem o MESMO formato de dias/horário/fuso que
 * `Back_end/src/lib/tickets/approval-deadline.ts` usa para a janela do aprovador —
 * mas SEM `countBusinessHoursOnly`: o horário da empresa não tem esse
 * interruptor (a meta da fila é sempre em DIAS úteis — D1 — nunca em horas
 * corridas por opção). São dois tipos deliberadamente parecidos, não o
 * mesmo: `approval-deadline.ts` continua intocado.
 *
 * **Dias úteis ≠ horas úteis acumuladas (D1).** `addBusinessDays` conta DIAS
 * do calendário (pula fim de semana/feriado/exceção fechada inteiros).
 * `addBusinessMinutes`/`businessMinutesBetween` contam MINUTOS dentro do
 * expediente — usados só para exibir "quanto falta" e o limiar de risco
 * (D19), nunca para calcular o prazo em si (isso é `addBusinessDays`). As
 * duas contagens divergem de propósito: D+3 (três dias úteis) não é o mesmo
 * que 72 horas úteis acumuladas (3 × 24h) — numa janela de 10h/dia, 72h de
 * expediente levam mais de 7 dias úteis para se completar. Só coincidem por
 * acaso de calendário; nunca são a mesma conta.
 *
 * **Falha explícita, nunca prazo parcial.** `nextBusinessInstant` e
 * `addBusinessDays` — as duas funções que decidem um PRAZO — lançam
 * `CalendarSearchExhaustedError` se o teto de busca (`MAX_DAY_STEPS`) esgota
 * sem confirmar abertura suficiente. Nunca devolvem uma data não confirmada,
 * parcial ou anterior ao que foi pedido: uma configuração de calendário sem
 * dia útil alcançável tem que aparecer como erro para quem chama, não como
 * um SLA silenciosamente errado. `addBusinessMinutes`/`businessMinutesBetween`
 * (só exibição) mantêm o fallback silencioso — não são o prazo.
 */

import { pascoa } from "@backend/lib/calendario-editorial/datas-comemorativas";
import { hmToMinutes } from "@backend/lib/usuarios/schedule";
import { zonedTimeToUtc } from "@backend/lib/usuarios/classify-hours";

/**
 * Janela de expediente: dias da semana, horário e fuso. Mesmo formato de
 * `BusinessWindow` em `approval-deadline.ts`, sem `countBusinessHoursOnly`
 * (ver comentário do módulo).
 */
export interface BusinessWindow {
  /** 0=domingo … 6=sábado. */
  businessDays: number[];
  /** "HH:MM" no fuso abaixo. */
  businessStart: string;
  businessEnd: string;
  /** IANA, ex.: "America/Sao_Paulo". */
  timezone: string;
}

export type CalendarExceptionKind = "CLOSED" | "OPEN";

/**
 * Exceção autorizada da empresa (D7): recesso/feriado local (`CLOSED`) ou
 * plantão/expediente especial (`OPEN`, com horário próprio). Precedência
 * sobre feriado nacional e sobre a regra da semana (seção 3.5 do
 * planejamento).
 */
export interface CalendarException {
  /** "AAAA-MM-DD", data LOCAL no fuso da janela. */
  date: string;
  kind: CalendarExceptionKind;
  /** Só para `kind: "OPEN"`. Ausente = usa o horário padrão da janela. */
  start?: string;
  end?: string;
}

// ---------------------------------------------------------------------------
// Feriados nacionais (D6 — lista fechada, decidida)
// ---------------------------------------------------------------------------

/**
 * Os 9 feriados nacionais fixos (D6, opção A) — "MM-DD". Carnaval, Quarta de
 * Cinzas, Corpus Christi, véspera de Natal/Ano-novo e feriados municipais
 * NÃO entram aqui: só valem por exceção explícita (D7), porque não têm a
 * mesma certeza de vigência que estes (base legal federal).
 */
const FIXED_NATIONAL_HOLIDAYS_MM_DD = new Set<string>([
  "01-01", // Confraternização Universal
  "04-21", // Tiradentes
  "05-01", // Dia do Trabalho
  "09-07", // Independência do Brasil
  "10-12", // Nossa Senhora Aparecida
  "11-02", // Finados
  "11-15", // Proclamação da República
  "11-20", // Consciência Negra
  "12-25", // Natal
]);

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function dateKeyOf(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** Sexta-feira Santa do ano: Páscoa (`pascoa`, Gauss/Meeus) − 2 dias. */
function goodFridayDateKey(year: number): string {
  const easter = pascoa(year);
  const d = new Date(
    easter.getFullYear(),
    easter.getMonth(),
    easter.getDate() - 2,
  );
  return dateKeyOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/**
 * `dateKey` ("AAAA-MM-DD") é feriado nacional pela lista fechada de D6? Só os
 * 9 fixos + Sexta-feira Santa (móvel, via Páscoa) — nenhuma outra data.
 */
export function isNationalHoliday(dateKey: string): boolean {
  const [yearStr, mm, dd] = dateKey.split("-");
  if (FIXED_NATIONAL_HOLIDAYS_MM_DD.has(`${mm}-${dd}`)) return true;
  return dateKey === goodFridayDateKey(Number(yearStr));
}

// ---------------------------------------------------------------------------
// Leitura do relógio de parede num fuso IANA (mesma técnica de
// `approval-deadline.ts`/`classify-hours.ts` — só `Intl.DateTimeFormat`, sem
// lib de fuso instalada no projeto)
// ---------------------------------------------------------------------------

interface LocalMoment {
  dateKey: string;
  /** 0=domingo … 6=sábado. */
  weekday: number;
  /** Minutos desde a meia-noite local. */
  minutesOfDay: number;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    // Um único formatter cobre data + dia da semana + hora:minuto de uma vez
    // (nem `approval-deadline.ts` nem `classify-hours.ts` expõem os dois
    // juntos hoje — evita duas chamadas a `Intl` por instante lido).
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, fmt);
  }
  return fmt;
}

function localMoment(at: Date, timeZone: string): LocalMoment {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const hour = parts.hour === "24" ? 0 : Number(parts.hour);
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAY_INDEX[parts.weekday as string] ?? 0,
    minutesOfDay: hour * 60 + Number(parts.minute),
  };
}

/** Instante absoluto de (data local + minutos-desde-meia-noite) num fuso — reaproveita `zonedTimeToUtc` (`lib/usuarios/classify-hours.ts`), não reimplementa a correção de offset. */
function toInstant(
  dateKey: string,
  minutesOfDay: number,
  timeZone: string,
): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  return zonedTimeToUtc(y, m, d, minutesOfDay, timeZone);
}

/** `dateKey` deslocada em `days` dias corridos — aritmética de calendário pura (âncora em UTC só como container de y/m/d, nunca misturada com instante real). */
export function shiftDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return dateKeyOf(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

/** Dia da semana de uma `dateKey`, sem depender de fuso (calendário puro). */
export function weekdayOfDateKey(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// ---------------------------------------------------------------------------
// Precedência do dia: exceção > feriado nacional > regra da semana
// ---------------------------------------------------------------------------

interface ResolvedDay {
  open: boolean;
  /** Só relevante quando `open`. */
  startMinutes: number;
  endMinutes: number;
}

const CLOSED_DAY: ResolvedDay = { open: false, startMinutes: 0, endMinutes: 0 };

function indexExceptions(
  exceptions: readonly CalendarException[],
): Map<string, CalendarException> {
  const map = new Map<string, CalendarException>();
  for (const exception of exceptions) map.set(exception.date, exception);
  return map;
}

function resolveDay(
  dateKey: string,
  window: BusinessWindow,
  exceptionsByDate: Map<string, CalendarException>,
): ResolvedDay {
  const exception = exceptionsByDate.get(dateKey);
  if (exception) {
    if (exception.kind === "CLOSED") return CLOSED_DAY;
    return {
      open: true,
      startMinutes: hmToMinutes(exception.start ?? window.businessStart),
      endMinutes: hmToMinutes(exception.end ?? window.businessEnd),
    };
  }
  if (isNationalHoliday(dateKey)) return CLOSED_DAY;
  if (!window.businessDays.includes(weekdayOfDateKey(dateKey)))
    return CLOSED_DAY;
  return {
    open: true,
    startMinutes: hmToMinutes(window.businessStart),
    endMinutes: hmToMinutes(window.businessEnd),
  };
}

/** O instante está dentro do expediente (janela, feriado e exceção já combinados)? */
// ---------------------------------------------------------------------------
// Contagem de DIAS úteis (Metas — GOALS.1, `docs/metas.md`)
// ---------------------------------------------------------------------------

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertDateKey(dateKey: string): void {
  const [y, m, d] = dateKey.split("-").map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (
    !DATE_KEY_RE.test(dateKey) ||
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== m - 1 ||
    probe.getUTCDate() !== d
  ) {
    throw new RangeError(`Data inválida (use AAAA-MM-DD): ${dateKey}`);
  }
}

/**
 * O dia LOCAL `dateKey` conta como dia útil? Mesma precedência do motor
 * (exceção > feriado nacional > regra da semana): `OPEN` abre fim de semana
 * ou feriado, `CLOSED` fecha dia de semana. Só o DIA importa, nunca a hora.
 * Sem nenhum dia útil configurado, todo dia conta — mesmo fallback de
 * `addBusinessDays` (dias corridos), não uma falha.
 */
export function isBusinessDay(
  dateKey: string,
  window: BusinessWindow,
  exceptions: readonly CalendarException[] = [],
): boolean {
  assertDateKey(dateKey);
  if (window.businessDays.length === 0) return true;
  return resolveDay(dateKey, window, indexExceptions(exceptions)).open;
}

/**
 * Dias úteis de `fromKey` a `toKey`, os DOIS inclusivos, em ordem — chaves
 * "AAAA-MM-DD" do calendário local da janela. Aritmética de calendário pura:
 * não lê relógio nem fuso do processo (quem chama resolve "que dia é hoje"
 * no fuso da empresa). Intervalo invertido devolve vazio; mais de
 * `MAX_DAY_STEPS` dias lança `RangeError` — nunca laço sem teto.
 */
export function businessDayKeysBetween(
  fromKey: string,
  toKey: string,
  window: BusinessWindow,
  exceptions: readonly CalendarException[] = [],
): string[] {
  assertDateKey(fromKey);
  assertDateKey(toKey);
  if (toKey < fromKey) return [];
  const exceptionsByDate = indexExceptions(exceptions);
  const keys: string[] = [];
  let cursorKey = fromKey;
  for (let step = 0; step < MAX_DAY_STEPS; step++) {
    const open =
      window.businessDays.length === 0 ||
      resolveDay(cursorKey, window, exceptionsByDate).open;
    if (open) keys.push(cursorKey);
    if (cursorKey === toKey) return keys;
    cursorKey = shiftDateKey(cursorKey, 1);
  }
  throw new RangeError(
    `businessDayKeysBetween: intervalo ${fromKey}..${toKey} maior que ${MAX_DAY_STEPS} dias.`,
  );
}

/** O instante está dentro do expediente (janela, feriado e exceção já combinados)? */
export function isBusinessMoment(
  at: Date,
  window: BusinessWindow,
  exceptions: readonly CalendarException[] = [],
): boolean {
  const exceptionsByDate = indexExceptions(exceptions);
  const { dateKey, minutesOfDay } = localMoment(at, window.timezone);
  const day = resolveDay(dateKey, window, exceptionsByDate);
  return (
    day.open &&
    minutesOfDay >= day.startMinutes &&
    minutesOfDay < day.endMinutes
  );
}

// ---------------------------------------------------------------------------
// Teto de segurança — nunca um laço infinito por configuração inválida
// (ex.: exceções fechando um ano inteiro). Contagem de iterações, não de
// tempo de relógio: ~366 passos de UM DIA cada, sempre rápido.
// ---------------------------------------------------------------------------
const MAX_DAY_STEPS = 366;

/**
 * O motor não conseguiu CONFIRMAR um instante de expediente dentro do teto
 * de busca — lançado só por `nextBusinessInstant` e `addBusinessDays` (as
 * funções que decidem um PRAZO). Nunca devolvem uma data não confirmada,
 * parcial ou anterior ao pedido: uma configuração de calendário sem dia
 * útil alcançável precisa aparecer como erro para quem chama, não como um
 * SLA silenciosamente errado (ex.: exceções fechando o ano inteiro,
 * `businessDays` sem nenhuma correspondência nas exceções, ou pedir mais
 * dias úteis do que o teto consegue verificar).
 */
export class CalendarSearchExhaustedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalendarSearchExhaustedError";
  }
}

/**
 * Núcleo de "próxima abertura", já com o índice de exceções pronto — usado
 * por `nextBusinessInstant`, `addBusinessDays`, `addBusinessMinutes` e
 * `businessMinutesBetween` para não reconstruir o `Map` de exceções a cada
 * chamada interna.
 *
 * Percorre DIA A DIA (nunca minuto a minuto) — mesmo com semanas fechadas
 * por exceção, o teto de `MAX_DAY_STEPS` garante término rápido.
 *
 * `onExhausted` decide o que fazer quando o teto esgota sem achar abertura:
 * por padrão devolve `from` sem confirmar nada (usado pelos dois usos de
 * EXIBIÇÃO, `addBusinessMinutes`/`businessMinutesBetween` — um valor
 * aproximado ali é inofensivo, não é o prazo). `strictNextBusinessInstant`
 * substitui esse padrão por uma falha explícita, para quem decide o prazo.
 */
function coreNextBusinessInstant(
  from: Date,
  window: BusinessWindow,
  exceptionsByDate: Map<string, CalendarException>,
  onExhausted: (from: Date) => Date = (f) => f,
): Date {
  const { dateKey, minutesOfDay } = localMoment(from, window.timezone);
  const today = resolveDay(dateKey, window, exceptionsByDate);
  if (
    today.open &&
    minutesOfDay >= today.startMinutes &&
    minutesOfDay < today.endMinutes
  ) {
    return from; // já dentro do expediente
  }
  if (today.open && minutesOfDay < today.startMinutes) {
    // Mesmo dia, só falta a abertura chegar.
    return toInstant(dateKey, today.startMinutes, window.timezone);
  }
  let cursorKey = dateKey;
  for (let step = 0; step < MAX_DAY_STEPS; step++) {
    cursorKey = shiftDateKey(cursorKey, 1);
    const day = resolveDay(cursorKey, window, exceptionsByDate);
    if (day.open)
      return toInstant(cursorKey, day.startMinutes, window.timezone);
  }
  return onExhausted(from);
}

/**
 * Mesmo núcleo de `coreNextBusinessInstant`, mas FALHA (nunca devolve `from`
 * sem confirmar) quando o teto esgota — usada só por `nextBusinessInstant` e
 * `addBusinessDays`.
 */
function strictNextBusinessInstant(
  from: Date,
  window: BusinessWindow,
  exceptionsByDate: Map<string, CalendarException>,
): Date {
  return coreNextBusinessInstant(from, window, exceptionsByDate, () => {
    throw new CalendarSearchExhaustedError(
      `Nenhum instante de expediente confirmado em ${MAX_DAY_STEPS} dias a partir de ${from.toISOString()} — calendário sem dia útil alcançável (feriados/exceções fechando tudo, ou "businessDays" sem correspondência nas exceções). O prazo não pode ser calculado com essa configuração.`,
    );
  });
}

/**
 * Próximo instante em que o expediente está aberto — `from` mesmo, se já
 * estiver dentro. Sem nenhum dia útil configurado, devolve `from` (não há
 * restrição nenhuma: todo instante já é "aberto", mesma leitura do fallback
 * de `addBusinessDays`/`addBusinessMinutes` — não é falha, é a regra "sem
 * dias configurados"). Com dias configurados mas nenhum confirmável dentro
 * do teto de busca, lança `CalendarSearchExhaustedError`.
 */
export function nextBusinessInstant(
  from: Date,
  window: BusinessWindow,
  exceptions: readonly CalendarException[] = [],
): Date {
  if (window.businessDays.length === 0) return from;
  return strictNextBusinessInstant(from, window, indexExceptions(exceptions));
}

/**
 * `from` + `days` dias ÚTEIS (D1) — nunca N × 24h de expediente acumuladas.
 *
 * "N dias úteis" = o MESMO horário local no N-ésimo dia útil seguinte à
 * entrada. Se `from` está fora do expediente (fim de semana, feriado, fora
 * do horário), a contagem começa na PRÓXIMA abertura — o resultado "é trazido
 * para dentro do expediente daquele dia" antes de somar os dias.
 *
 * Sem nenhum dia útil configurado (`businessDays` vazio), cai para dias
 * corridos de 24h — mesma filosofia de fallback de `approvalDeadline`
 * (contar dia útil pra sempre travaria; não é falha, é a regra "sem dias
 * configurados").
 *
 * Com dias configurados mas sem abertura suficiente confirmável dentro do
 * teto de busca (calendário efetivamente fechado, ou menos dias úteis
 * alcançáveis do que `days` pede), lança `CalendarSearchExhaustedError` —
 * nunca devolve um prazo parcial, não confirmado ou anterior ao pedido.
 */
export function addBusinessDays(
  from: Date,
  days: number,
  window: BusinessWindow,
  exceptions: readonly CalendarException[] = [],
): Date {
  if (window.businessDays.length === 0) {
    return new Date(from.getTime() + days * 24 * 3_600_000);
  }
  const exceptionsByDate = indexExceptions(exceptions);
  const anchorInstant = strictNextBusinessInstant(
    from,
    window,
    exceptionsByDate,
  );
  const anchor = localMoment(anchorInstant, window.timezone);

  let cursorKey = anchor.dateKey;
  let counted = 0;
  for (let step = 0; step < MAX_DAY_STEPS && counted < days; step++) {
    cursorKey = shiftDateKey(cursorKey, 1);
    if (resolveDay(cursorKey, window, exceptionsByDate).open) counted++;
  }
  if (counted < days) {
    // Teto atingido sem achar dias úteis suficientes (configuração inválida
    // — ex.: exceções fechando o ano inteiro, ou `days` maior do que o teto
    // consegue confirmar). Falha explícita: nunca inventa um prazo a partir
    // de uma contagem incompleta.
    throw new CalendarSearchExhaustedError(
      `addBusinessDays: só ${counted} de ${days} dias úteis confirmados em ${MAX_DAY_STEPS} dias a partir de ${anchorInstant.toISOString()} — calendário sem dias úteis suficientes alcançáveis. O prazo não pode ser calculado com essa configuração.`,
    );
  }

  // Preserva o horário-do-dia da âncora. Se esse horário cair fora do
  // expediente do dia de chegada (ex.: plantão mais curto que o padrão),
  // avança para a próxima abertura a partir dali — nunca devolve um instante
  // fechado.
  const arrival = toInstant(cursorKey, anchor.minutesOfDay, window.timezone);
  return strictNextBusinessInstant(arrival, window, exceptionsByDate);
}

/**
 * `from` + `minutes` MINUTOS ÚTEIS (só os que caem dentro do expediente) —
 * usada apenas para "tempo restante" exibido e o limiar de risco (D19),
 * NUNCA para calcular o prazo (`addBusinessDays` é quem faz isso — são
 * contagens diferentes de propósito, ver comentário do módulo).
 *
 * Avança dia a dia, consumindo o expediente inteiro de cada dia aberto de
 * uma vez (nunca minuto a minuto por um dia fechado) — exato ao minuto onde
 * importa, rápido onde não importa.
 */
export function addBusinessMinutes(
  from: Date,
  minutes: number,
  window: BusinessWindow,
  exceptions: readonly CalendarException[] = [],
): Date {
  if (window.businessDays.length === 0) {
    return new Date(from.getTime() + minutes * 60_000);
  }
  const exceptionsByDate = indexExceptions(exceptions);
  let remaining = minutes;
  let cursor = coreNextBusinessInstant(from, window, exceptionsByDate);

  for (let step = 0; step < MAX_DAY_STEPS && remaining > 0; step++) {
    const { dateKey, minutesOfDay } = localMoment(cursor, window.timezone);
    const day = resolveDay(dateKey, window, exceptionsByDate);
    const availableToday = day.endMinutes - minutesOfDay;
    if (remaining <= availableToday) {
      return toInstant(dateKey, minutesOfDay + remaining, window.timezone);
    }
    remaining -= availableToday;
    cursor = coreNextBusinessInstant(
      toInstant(dateKey, day.endMinutes, window.timezone),
      window,
      exceptionsByDate,
    );
  }
  return cursor;
}

/**
 * Minutos ÚTEIS entre `a` e `b` (negativo se `b` vem antes de `a`) — inverso
 * de `addBusinessMinutes`: `businessMinutesBetween(a, addBusinessMinutes(a, m)) === m`.
 * Mesma restrição de uso: nunca para calcular prazo, só para exibição.
 */
export function businessMinutesBetween(
  a: Date,
  b: Date,
  window: BusinessWindow,
  exceptions: readonly CalendarException[] = [],
): number {
  if (b.getTime() < a.getTime()) {
    return -businessMinutesBetween(b, a, window, exceptions);
  }
  if (window.businessDays.length === 0) {
    return Math.round((b.getTime() - a.getTime()) / 60_000);
  }
  const exceptionsByDate = indexExceptions(exceptions);
  let total = 0;
  let cursor = coreNextBusinessInstant(a, window, exceptionsByDate);

  for (
    let step = 0;
    step < MAX_DAY_STEPS && cursor.getTime() < b.getTime();
    step++
  ) {
    const { dateKey } = localMoment(cursor, window.timezone);
    const day = resolveDay(dateKey, window, exceptionsByDate);
    const dayClose = toInstant(dateKey, day.endMinutes, window.timezone);
    const segmentEnd = dayClose.getTime() < b.getTime() ? dayClose : b;
    total += Math.max(
      0,
      Math.round((segmentEnd.getTime() - cursor.getTime()) / 60_000),
    );
    cursor = coreNextBusinessInstant(dayClose, window, exceptionsByDate);
  }
  return total;
}
