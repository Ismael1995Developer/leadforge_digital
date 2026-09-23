/**
 * Quando o prazo do aprovador vence.
 *
 * O briefing pede a janela "respeitando a jornada configurada, sem assumir
 * silenciosamente horas corridas". Este módulo é essa definição explícita.
 *
 * **Horas ÚTEIS, por padrão.** 48h corridas num pedido enviado sexta às 16h
 * venceriam domingo às 16h: o principal seria considerado omisso sem nunca
 * ter tido um dia de trabalho para responder, e o secundário receberia um
 * encaminhamento indevido. Contando horas úteis, o relógio só corre dentro do
 * expediente — o fim de semana não consome nada do prazo.
 *
 * **Uma hora útil é um MINUTO DENTRO DA JANELA, e a conta surpreende.** Numa
 * janela de 10h/dia, 48h úteis são 4,8 DIAS de expediente, não dois: um
 * pedido de segunda 08:00 vence na SEXTA às 16:00 (prova em
 * `approval-deadline.test.ts`, "48h úteis = quase 5 dias de expediente").
 * Quem lê "48 horas para responder" tende a entender "dois dias" — não é o
 * que o código faz, e nunca foi.
 *
 * > **Correção (2026-09-22, achado B2 de `docs/tickets-2c-fila-sla.md`).**
 * > Este comentário afirmava que as 48h de sexta 16h "caem na terça-feira à
 * > tarde". Estava ERRADO e contradizia o próprio teste do módulo: de sexta
 * > 16h sobram 2h úteis na sexta, e as 46h restantes consomem quatro dias
 * > inteiros e parte do quinto — o vencimento cai na SEXTA seguinte, não na
 * > terça. O comportamento do código nunca mudou; só a descrição estava
 * > errada. **Nada foi ajustado no cálculo** — a 2B permanece intocada.
 * >
 * > Foi justamente para não herdar essa ambiguidade que a fila da 2C (D1)
 * > adotou **dias úteis** como unidade, e não horas úteis acumuladas: "D+3" é
 * > o mesmo horário no 3º dia útil seguinte, uma promessa que se lê sem
 * > calculadora. Os dois relógios são independentes e assim devem ficar —
 * > ver `business-calendar.ts` e o achado B9.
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
 * Um formatador por fuso, criado uma vez.
 *
 * Construir `Intl.DateTimeFormat` é a parte cara, e `approvalDeadline` o
 * chamava a cada passo de 5 minutos — milhares de vezes para um prazo de
 * 48h úteis. O vencimento agora é calculado NA EMISSÃO do pedido, dentro da
 * transação da triagem (que segura o lock de exposição do espaço), então esse
 * custo passou a importar.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    formatters.set(timeZone, fmt);
  }
  return fmt;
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
  const fmt = formatterFor(timeZone);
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
