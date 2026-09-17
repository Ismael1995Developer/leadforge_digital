/**
 * Quando o prazo do aprovador vence.
 *
 * O briefing pede a janela "respeitando a jornada configurada, sem assumir
 * silenciosamente horas corridas". Este módulo é essa definição explícita.
 *
 * **Horas ÚTEIS, por padrão.** 48h corridas num pedido enviado sexta às 16h
 * venceriam domingo às 16h: o principal seria considerado omisso sem nunca
 * ter tido um dia de trabalho para responder, e o secundário receberia um
 * encaminhamento indevido. Contando horas úteis, as mesmas 48h caem na
 * terça-feira à tarde — que é o que "dois dias para responder" significa para
 * quem recebe.
 *
 * **Horas corridas continuam disponíveis**, por configuração
 * (`countBusinessHoursOnly = false`), para quem opera em regime de plantão.
 * A escolha fica gravada e visível, nunca implícita.
 *
 * A janela (dias, início, fim, fuso) vem de `TicketApproverConfig`, POR
 * ESPAÇO — não de `WorkSchedule`, que é por usuário: um aprovador externo não
 * tem jornada cadastrada, e a agenda pessoal de um técnico não é promessa
 * feita a ninguém.
 *
 * Puro e determinístico: recebe o instante e a janela, devolve o vencimento.
 */

export interface BusinessWindow {
  /** 0=domingo … 6=sábado. */
  businessDays: number[];
  /** "HH:MM" no fuso abaixo. */
  businessStart: string;
  businessEnd: string;
  /** IANA, ex.: "America/Sao_Paulo". */
  timezone: string;
  countBusinessHoursOnly: boolean;
}

/** Minutos desde a meia-noite, a partir de "HH:MM". */
function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Componentes locais de uma data num fuso IANA.
 *
 * `Intl` em vez de aritmética com offset fixo: o Brasil já teve horário de
 * verão e pode ter de novo, e somar "-3h" cravado erraria por uma hora
 * durante meses sem ninguém notar.
 */
function localParts(
  date: Date,
  timeZone: string,
): {
  weekday: number;
  minutes: number;
} {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const partes = Object.fromEntries(
    fmt.formatToParts(date).map((p) => [p.type, p.value]),
  );
  const DIAS: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const hora = Number(partes.hour === "24" ? "0" : partes.hour);
  return {
    weekday: DIAS[partes.weekday as string] ?? 0,
    minutes: hora * 60 + Number(partes.minute),
  };
}

/** O instante está dentro do expediente? */
export function isWithinBusinessHours(
  at: Date,
  window: BusinessWindow,
): boolean {
  const { weekday, minutes } = localParts(at, window.timezone);
  if (!window.businessDays.includes(weekday)) return false;
  return (
    minutes >= toMinutes(window.businessStart) &&
    minutes < toMinutes(window.businessEnd)
  );
}

/** Um minuto de cada vez seria exato e lento; o passo é de 5 minutos. */
const STEP_MINUTES = 5;

/**
 * Vencimento do prazo, a partir de `from`.
 *
 * Avança em passos curtos e só CONTA os que caem no expediente. É mais lento
 * que uma fórmula fechada, e deliberadamente: a fórmula precisa tratar
 * feriado, virada de dia, semana e horário de verão, e cada caso desses é uma
 * chance de errar em silêncio num prazo que as pessoas vão cobrar.
 *
 * Com `countBusinessHoursOnly = false`, é soma direta.
 */
export function approvalDeadline(
  from: Date,
  hours: number,
  window: BusinessWindow,
): Date {
  if (!window.countBusinessHoursOnly) {
    return new Date(from.getTime() + hours * 3_600_000);
  }
  if (window.businessDays.length === 0) {
    // Sem dia útil configurado, contar horas úteis nunca terminaria. Cair
    // para horas corridas é o comportamento menos surpreendente — e o
    // vencimento existe.
    return new Date(from.getTime() + hours * 3_600_000);
  }

  let restante = hours * 60;
  let cursor = new Date(from.getTime());
  // Teto de segurança: ~1 ano de passos. Nunca deve ser alcançado; existe
  // para um erro de configuração não virar laço infinito num cron.
  const MAX_PASSOS = (365 * 24 * 60) / STEP_MINUTES;
  let passos = 0;

  while (restante > 0 && passos < MAX_PASSOS) {
    passos++;
    const proximo = new Date(cursor.getTime() + STEP_MINUTES * 60_000);
    // O trecho conta se o INÍCIO dele estava no expediente.
    if (isWithinBusinessHours(cursor, window)) {
      restante -= STEP_MINUTES;
    }
    cursor = proximo;
  }
  return cursor;
}

/** O prazo já venceu? */
export function isDeadlineExpired(
  deadline: Date,
  now: Date = new Date(),
): boolean {
  return now.getTime() >= deadline.getTime();
}
