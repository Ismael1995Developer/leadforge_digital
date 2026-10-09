/**
 * Helpers de data puros — sem Prisma, sem auth, sem `next/headers`, sem
 * `server-only`, sem dependência de domínio. Importável tanto por código
 * server quanto por componente `"use client"`.
 */

import { addMonths } from "./recurrence";

/**
 * Meia-noite LOCAL de `date` (ou de agora, se omitido). Nunca muta o
 * argumento recebido — sempre clona antes de zerar a hora, pra quem chama
 * poder reutilizar o `Date` original com segurança depois.
 */
export function startOfDay(date: Date = new Date()): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Soma `n` dias LOCAIS a `date` (ou a agora, se omitido). Nunca muta o
 * argumento recebido. Aceita `n` negativo. Pura aritmética de calendário
 * (`setDate`), mesma técnica já usada (duplicada) em dashboard/dateRange.ts,
 * dashboard/radar.ts, cobranca/repository.ts e
 * calendario-editorial/datas-comemorativas.ts — este é o ponto único a
 * reaproveitar daqui pra frente (as duplicatas privadas existentes não foram
 * tocadas, é um cleanup à parte).
 */
export function addDays(date: Date = new Date(), n: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

/** `date` formatada como `YYYY-MM-DD` (fuso LOCAL, não UTC) — o formato que
 *  `dueDate`/inputs `type="date"` esperam em todo o sistema. */
export function toDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Decompõe uma data "YYYY-MM-DD" em partes numéricas — puro parsing de
 * string, sem qualquer conversão de fuso. Ponto único para quem precisa
 * andar em aritmética de calendário UTC a partir de um período (from/to) já
 * em formato ISO puro — ver `nextDateStr` abaixo.
 */
export function parseDateStr(dateStr: string): {
  year: number;
  month: number;
  day: number;
} {
  const [year, month, day] = dateStr.split("-").map(Number);
  return { year, month, day };
}

/**
 * Dia seguinte a `dateStr` (YYYY-MM-DD) — aritmética pura de calendário em
 * UTC, nunca a hora local do processo (que pode rodar num fuso diferente do
 * período pedido). Usado para montar o limite EXCLUSIVO de um range
 * (`< nextDateStr(to)`) a partir de datas inclusivas de UI.
 */
export function nextDateStr(dateStr: string): string {
  const { year, month, day } = parseDateStr(dateStr);
  const d = new Date(Date.UTC(year, month - 1, day + 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate(),
  ).padStart(2, "0")}`;
}

/**
 * Soma `n` meses ao dia-de-calendário LOCAL de `date` (ano/mês/dia, sem
 * componente de hora/fuso) — reaproveita `addMonths` (shared/recurrence.ts,
 * já usado por Financeiro/Contratos, clampa overflow de mês) em vez de
 * duplicar a lógica de clamp, mas faz a ponte de convenção: `addMonths` lê e
 * escreve via getters UTC (correto pro caso dele — datas já ancoradas em UTC
 * vindas do Postgres), enquanto este arquivo trabalha em calendário LOCAL
 * (`addDays`/`toDateInputValue`). Passar um `Date` local direto pra
 * `addMonths` daria resultado errado em fusos com offset positivo (ex.:
 * UTC+9) — aqui ancora em UTC só pra chamada, e devolve o resultado de volta
 * como data LOCAL, consistente com o resto deste módulo.
 */
export function addCalendarMonths(date: Date, months: number): Date {
  const utcAnchor = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
  );
  const result = addMonths(utcAnchor, months);
  return new Date(
    result.getUTCFullYear(),
    result.getUTCMonth(),
    result.getUTCDate(),
  );
}

/**
 * "YYYY-MM-DD" do instante no fuso dado — o dia da OPERAÇÃO
 * (`CompanyInfo.timezone`), não o do servidor (o container roda em UTC; às
 * 22h de São Paulo o servidor já está no dia seguinte).
 */
export function dateKeyInTimeZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Meia-noite UTC do dia corrente da operação: o corte de "vencida" para datas
 * gravadas como DIA (o Financeiro grava `dueDate` como meia-noite UTC do
 * vencimento). Fatura vencida é `dueDate < startOfOperationDayUtc(now, tz)` —
 * a mesma regra do ciclo de vida (lib/ciclo-vida) e do desbloqueio por
 * inadimplência (lib/clientes/blocking).
 */
export function startOfOperationDayUtc(now: Date, timeZone: string): Date {
  return new Date(`${dateKeyInTimeZone(now, timeZone)}T00:00:00Z`);
}
