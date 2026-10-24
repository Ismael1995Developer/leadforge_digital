/**
 * O que uma decisão do aprovador precisa ter para valer.
 *
 * Três respostas possíveis, e cada uma exige coisas diferentes:
 *
 * - `APPROVED`  — nada além do clique. O motivo é opcional (aprovar não deixa
 *                 ninguém sem saber o que fazer).
 * - `REJECTED`  — motivo OBRIGATÓRIO. Uma recusa sem motivo não dá ao
 *                 solicitante nada para agir: ele não sabe se é preço, prazo,
 *                 escopo ou engano.
 * - `DEFERRED`  — motivo E data obrigatórios. "Adiar" sem data é uma recusa
 *                 disfarçada (o chamado ficaria parado para sempre), e sem
 *                 motivo ninguém sabe o que precisa mudar até lá.
 *
 * Puro: recebe a entrada e o relógio, devolve o que gravar ou lança
 * `BadRequestError` com uma frase que a pessoa consegue agir sobre. Vive fora
 * do repositório e da rota porque as duas precisam da MESMA regra — a rota
 * para responder rápido, o repositório porque o backend é a autoridade e não
 * confia no que veio do navegador.
 */

import { BadRequestError } from "@backend/lib/api";

export type ClientDecision = "APPROVED" | "REJECTED" | "DEFERRED";

export const CLIENT_DECISIONS: readonly ClientDecision[] = [
  "APPROVED",
  "REJECTED",
  "DEFERRED",
];

/**
 * Menos que isto não é motivo, é "ok", "." ou "não". O limite não tenta
 * julgar a qualidade — só barra o preenchimento para passar pelo campo.
 */
export const MIN_REASON_LENGTH = 5;
export const MAX_REASON_LENGTH = 1000;

/**
 * Adiar para além disto é quase certamente erro de digitação (2062 em vez de
 * 2026). Um adiamento de mais de um ano não é adiamento: é um "não" que não
 * teve coragem de dizer.
 */
export const MAX_DEFER_DAYS = 365;

const DAY_MS = 24 * 60 * 60 * 1000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Fuso em que a DATA do adiamento é lida quando o espaço não configurou um. */
export const DEFAULT_DECISION_TIMEZONE = "America/Sao_Paulo";

export interface ClientDecisionInput {
  decision: ClientDecision;
  reason?: string | null;
  /**
   * "AAAA-MM-DD" (o que o campo de data do navegador entrega) ou um `Date`
   * já resolvido. A string é lida no fuso do espaço, não em UTC — ver
   * `startOfDayInZone`.
   */
  deferredUntil?: string | Date | null;
}

export interface NormalizedClientDecision {
  decision: ClientDecision;
  reason: string | null;
  deferredUntil: Date | null;
}

/** Deslocamento do fuso em relação ao UTC, em ms, num instante dado. */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p = Object.fromEntries(
    fmt.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]),
  );
  const asIfUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second),
  );
  return asIfUtc - utcMs;
}

/**
 * O instante em que "AAAA-MM-DD" COMEÇA no fuso dado.
 *
 * `new Date("2026-09-30")` é meia-noite em UTC, ou seja, 21h do dia 29 em São
 * Paulo: o atendimento seria liberado na noite ANTERIOR à data que a pessoa
 * escolheu. `Intl` em vez de "−03:00" cravado, pelo mesmo motivo de
 * `approval-deadline.ts`: o offset é do fuso, não da nossa memória dele.
 */
export function startOfDayInZone(ymd: string, timeZone: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const wallAsUtc = Date.UTC(y, m - 1, d, 0, 0, 0);
  const first = wallAsUtc - zoneOffsetMs(wallAsUtc, timeZone);
  // Um segundo passo cobre a virada de horário de verão: o offset em
  // `wallAsUtc` pode não ser o offset vigente em `first`.
  const second = wallAsUtc - zoneOffsetMs(first, timeZone);
  return new Date(second);
}

/** Valida a data de adiamento e a devolve como instante. */
function resolveDeferral(
  raw: string | Date | null | undefined,
  timeZone: string,
  now: Date,
): Date {
  if (raw == null || raw === "") {
    throw new BadRequestError("Informe até quando o atendimento fica adiado.");
  }

  let quando: Date;
  if (raw instanceof Date) {
    quando = raw;
  } else {
    if (!YMD.test(raw)) {
      throw new BadRequestError("Data de adiamento inválida.");
    }
    quando = startOfDayInZone(raw, timeZone);
  }
  if (Number.isNaN(quando.getTime())) {
    throw new BadRequestError("Data de adiamento inválida.");
  }
  // Estritamente no futuro: adiar para hoje é não adiar.
  if (quando.getTime() <= now.getTime()) {
    throw new BadRequestError(
      "A data de adiamento precisa ser a partir de amanhã.",
    );
  }
  if (quando.getTime() - now.getTime() > MAX_DEFER_DAYS * DAY_MS) {
    throw new BadRequestError(
      `O adiamento pode ir no máximo até ${MAX_DEFER_DAYS} dias. Se o serviço não deve mais ser feito, recuse.`,
    );
  }
  return quando;
}

/**
 * Confere a decisão e devolve exatamente o que gravar.
 *
 * `deferredUntil` só sobrevive em `DEFERRED`: gravá-lo numa aprovação ou
 * recusa deixaria uma data sem significado que a próxima leitura poderia
 * tratar como adiamento.
 */
export function normalizeClientDecision(
  input: ClientDecisionInput,
  options: { now?: Date; timeZone?: string } = {},
): NormalizedClientDecision {
  const now = options.now ?? new Date();
  const timeZone = options.timeZone ?? DEFAULT_DECISION_TIMEZONE;

  if (!CLIENT_DECISIONS.includes(input.decision)) {
    throw new BadRequestError("Decisão inválida.");
  }

  const reason = input.reason?.trim() || null;
  if (reason && reason.length > MAX_REASON_LENGTH) {
    throw new BadRequestError(
      `O motivo pode ter no máximo ${MAX_REASON_LENGTH} caracteres.`,
    );
  }

  if (input.decision === "APPROVED") {
    return { decision: "APPROVED", reason, deferredUntil: null };
  }

  if (!reason || reason.length < MIN_REASON_LENGTH) {
    throw new BadRequestError(
      input.decision === "REJECTED"
        ? "Conte o motivo da recusa — é o que permite à equipe entender o que fazer."
        : "Conte o motivo do adiamento.",
    );
  }

  if (input.decision === "REJECTED") {
    return { decision: "REJECTED", reason, deferredUntil: null };
  }

  return {
    decision: "DEFERRED",
    reason,
    deferredUntil: resolveDeferral(input.deferredUntil, timeZone, now),
  };
}
