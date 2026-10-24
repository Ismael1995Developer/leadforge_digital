/**
 * Presença e tempo ativo — regras PURAS (sem banco, sem React).
 *
 * O que este módulo NÃO é: controle de ponto. Tempo aqui é ESTIMATIVA de uso
 * da plataforma, medida por batidas do navegador; horas trabalhadas continuam
 * sendo as da Jornada (TaskTimeEntry, cronômetro). Os dois nunca se somam nem
 * se substituem — ver `lib/jornada`.
 *
 * Três decisões sustentam o resto:
 *
 * 1. A batida vem por DISPOSITIVO (cookie `deviceId`), não por aba. Dez abas
 *    abertas são uma sessão só.
 * 2. Cada batida credita `min(tempo desde a última, TETO)`. Duas abas batendo
 *    juntas creditam ~0 na segunda, porque o tempo já correu uma vez — é isso
 *    que impede o tempo de multiplicar.
 * 3. Aba em segundo plano ou sem interação NÃO bate. Uma aba esquecida aberta
 *    a noite inteira não vira "uso da plataforma".
 */

import { dayKeyInZone } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";

/** Intervalo entre batidas do cliente. Moderado de propósito (§11). */
export const HEARTBEAT_SECONDS = 60;

/**
 * Teto creditado por batida: o intervalo mais uma folga para atraso de rede
 * ou aba que congelou um instante. Um buraco maior que isso conta como
 * ausência, não como uso — é o que segura a aba que voltou depois de horas.
 */
export const MAX_CREDIT_SECONDS = 90;

/** Sem batida há mais que isso, a pessoa não está mais ONLINE. */
export const ONLINE_WINDOW_SECONDS = 3 * 60;

/**
 * Janela em que a sessão ainda é considerada VIVA, porém parada. Passou
 * disso, some do painel como OFFLINE (e a varredura de retenção encerra).
 */
export const IDLE_WINDOW_SECONDS = 30 * 60;

export type PresenceStatus = "ONLINE" | "INATIVO" | "OFFLINE";

export interface PresenceInput {
  lastSeenAt: Date;
  endedAt?: Date | null;
  revokedAt?: Date | null;
}

/**
 * ONLINE  = deu sinal agora há pouco.
 * INATIVO = a sessão existe, mas o sinal parou (aba aberta e sem uso).
 * OFFLINE = encerrada, revogada, ou sem sinal há tempo demais.
 */
export function presenceStatus(
  session: PresenceInput,
  now: Date,
): PresenceStatus {
  if (session.endedAt || session.revokedAt) return "OFFLINE";
  const idleSeconds = (now.getTime() - session.lastSeenAt.getTime()) / 1000;
  if (idleSeconds <= ONLINE_WINDOW_SECONDS) return "ONLINE";
  if (idleSeconds <= IDLE_WINDOW_SECONDS) return "INATIVO";
  return "OFFLINE";
}

/** Status do USUÁRIO = o melhor status entre os dispositivos dele. */
export function userStatus(
  sessions: readonly PresenceInput[],
  now: Date,
): PresenceStatus {
  let melhor: PresenceStatus = "OFFLINE";
  for (const s of sessions) {
    const status = presenceStatus(s, now);
    if (status === "ONLINE") return "ONLINE";
    if (status === "INATIVO") melhor = "INATIVO";
  }
  return melhor;
}

/**
 * Segundos que ESTA batida acrescenta ao tempo ativo.
 *
 * ATENÇÃO: em produção quem aplica esta regra é o UPDATE atômico de
 * `recordHeartbeat` (repository.ts) — precisa ser uma instrução só, senão
 * abas concorrentes leem o mesmo `lastSeenAt` e creditam o mesmo minuto
 * várias vezes. Esta função é a mesma regra em forma legível e testável;
 * mudar uma exige mudar a outra.
 *
 * Nunca é "agora menos o início da sessão": é só o intervalo desde a última
 * batida, limitado pelo teto. Duas consequências de propósito — batida
 * repetida de outra aba credita ~0, e volta de hibernação credita o teto, não
 * as horas paradas.
 */
export function creditSeconds(lastSeenAt: Date, now: Date): number {
  const elapsed = Math.floor((now.getTime() - lastSeenAt.getTime()) / 1000);
  if (elapsed <= 0) return 0;
  return Math.min(elapsed, MAX_CREDIT_SECONDS);
}

/** Chave do dia (YYYY-MM-DD) no fuso da operação, não em UTC. */
export function activeDayKey(
  instant: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  return dayKeyInZone(instant, timeZone);
}

/**
 * Sessão velha demais para continuar no painel. A varredura de retenção usa
 * isto para encerrar o que ficou pendurado (navegador fechado sem logout —
 * o caso comum, já que não existe evento de "fechei a aba" confiável).
 */
export function isStale(session: PresenceInput, now: Date): boolean {
  if (session.endedAt || session.revokedAt) return false;
  return (
    (now.getTime() - session.lastSeenAt.getTime()) / 1000 > IDLE_WINDOW_SECONDS
  );
}

/**
 * Resumo legível de navegador/SO a partir do User-Agent.
 *
 * Deliberadamente grosso: só família do navegador e do sistema. Guardar o UA
 * cru seria fingerprint — o §9 pede o mínimo necessário à finalidade de
 * segurança, e "Chrome · Windows" basta para alguém reconhecer o próprio
 * acesso numa lista.
 */
export function describeClient(userAgent: string | null | undefined): string {
  if (!userAgent) return "Desconhecido";
  const ua = userAgent.slice(0, 400);
  const navegador = /\bEdg\//.test(ua)
    ? "Edge"
    : /\bOPR\/|\bOpera\b/.test(ua)
      ? "Opera"
      : /\bChrome\//.test(ua)
        ? "Chrome"
        : /\bFirefox\//.test(ua)
          ? "Firefox"
          : /\bSafari\//.test(ua)
            ? "Safari"
            : "Outro";
  const sistema = /\bAndroid\b/.test(ua)
    ? "Android"
    : /\biPhone\b|\biPad\b|\biOS\b/.test(ua)
      ? "iOS"
      : /\bWindows\b/.test(ua)
        ? "Windows"
        : /\bMac OS X\b|\bMacintosh\b/.test(ua)
          ? "macOS"
          : /\bLinux\b/.test(ua)
            ? "Linux"
            : "Outro";
  return `${navegador} · ${sistema}`;
}

/** Horas com uma casa, para exibição ("2,5 h"). */
export function formatActiveSeconds(seconds: number): string {
  if (seconds <= 0) return "0 min";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1).replace(".", ",")} h`;
}
