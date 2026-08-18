/**
 * Validação compartilhada de filtros de observabilidade (Fase 7.6) — usada
 * pela listagem/detalhe (`repository.ts`) e pela exportação em arquivo
 * (`exportLogs.ts`) para não duplicar a checagem de data/level em cada um.
 */

import type { LogLevel } from "./types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_LEVELS: ReadonlySet<string> = new Set([
  "INFO",
  "WARN",
  "ERROR",
  "CRITICAL",
]);

/** `true` só para YYYY-MM-DD que corresponde a uma data de calendário real. */
export function isValidDateStamp(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

export function isValidLogLevel(value: string): value is LogLevel {
  return VALID_LEVELS.has(value);
}
