/**
 * Datas comemorativas do Brasil relevantes pra planejamento de social mídia —
 * feriados nacionais + datas de marketing (Dia das Mães, Black Friday etc.).
 * Computado por ano (não hardcoded) via algoritmo de Gauss/Meeus pra Páscoa,
 * então funciona pra qualquer ano sem manutenção anual. Só leitura — nunca
 * viram registro no banco (o usuário decide se transforma numa em post).
 */

export interface DataComemorativa {
  /** yyyy-mm-dd */
  date: string;
  nome: string;
}

/**
 * Domingo de Páscoa (algoritmo de Gauss/Meeus — calendário gregoriano).
 * Exportada para `Back_end/src/lib/tickets/business-calendar.ts` (2C) derivar a
 * Sexta-feira Santa sem reescrever o algoritmo — único cálculo de Páscoa do
 * projeto.
 */
export function pascoa(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 1-indexado
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

/** N-ésima ocorrência de um dia da semana num mês (weekday: 0=domingo...6=sábado, nth: 1-indexado). */
function nthWeekdayOfMonth(
  year: number,
  monthIndex: number,
  weekday: number,
  nth: number,
): Date {
  const first = new Date(year, monthIndex, 1);
  const offset = (weekday - first.getDay() + 7) % 7;
  return new Date(year, monthIndex, 1 + offset + (nth - 1) * 7);
}

function fmt(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getDatasComemorativas(year: number): DataComemorativa[] {
  const easter = pascoa(year);

  const items: DataComemorativa[] = [
    { date: fmt(new Date(year, 0, 1)), nome: "Confraternização Universal" },
    { date: fmt(addDays(easter, -47)), nome: "Carnaval" },
    { date: fmt(addDays(easter, -2)), nome: "Sexta-feira Santa" },
    { date: fmt(easter), nome: "Páscoa" },
    { date: fmt(new Date(year, 2, 8)), nome: "Dia Internacional da Mulher" },
    { date: fmt(new Date(year, 2, 15)), nome: "Dia do Consumidor" },
    { date: fmt(new Date(year, 3, 21)), nome: "Tiradentes" },
    { date: fmt(new Date(year, 4, 1)), nome: "Dia do Trabalho" },
    { date: fmt(nthWeekdayOfMonth(year, 4, 0, 2)), nome: "Dia das Mães" },
    { date: fmt(addDays(easter, 60)), nome: "Corpus Christi" },
    { date: fmt(new Date(year, 5, 12)), nome: "Dia dos Namorados" },
    { date: fmt(new Date(year, 5, 24)), nome: "Festa Junina / São João" },
    { date: fmt(nthWeekdayOfMonth(year, 7, 0, 2)), nome: "Dia dos Pais" },
    { date: fmt(new Date(year, 8, 7)), nome: "Independência do Brasil" },
    { date: fmt(new Date(year, 8, 15)), nome: "Dia do Cliente" },
    {
      date: fmt(new Date(year, 9, 12)),
      nome: "Nossa Sra. Aparecida / Dia das Crianças",
    },
    { date: fmt(new Date(year, 9, 15)), nome: "Dia do Professor" },
    { date: fmt(new Date(year, 9, 31)), nome: "Halloween" },
    { date: fmt(new Date(year, 10, 2)), nome: "Finados" },
    { date: fmt(new Date(year, 10, 15)), nome: "Proclamação da República" },
    { date: fmt(new Date(year, 10, 20)), nome: "Consciência Negra" },
    { date: fmt(nthWeekdayOfMonth(year, 10, 5, 4)), nome: "Black Friday" },
    { date: fmt(new Date(year, 11, 25)), nome: "Natal" },
    { date: fmt(new Date(year, 11, 31)), nome: "Réveillon" },
  ];

  return items.sort((a, b) => a.date.localeCompare(b.date));
}

/** Filtra as datas comemorativas de um ano só pro mês pedido (1-indexado). */
export function getDatasComemorativasDoMes(
  year: number,
  month: number,
): DataComemorativa[] {
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  return getDatasComemorativas(year).filter((d) => d.date.startsWith(prefix));
}

/** Converte datas customizadas (MM-DD) para o mesmo formato, dado um ano. */
export function mergeCustomHolidays(
  year: number,
  builtIn: DataComemorativa[],
  custom: { monthDay: string; nome: string }[],
): DataComemorativa[] {
  const all = [...builtIn];
  const existing = new Set(builtIn.map((d) => `${d.date}|${d.nome}`));
  for (const c of custom) {
    const date = `${year}-${c.monthDay}`;
    const key = `${date}|${c.nome}`;
    if (!existing.has(key)) {
      all.push({ date, nome: c.nome });
    }
  }
  return all.sort((a, b) => a.date.localeCompare(b.date));
}
