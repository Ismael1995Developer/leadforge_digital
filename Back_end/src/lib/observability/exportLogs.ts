/**
 * Exportação server-side dos logs em arquivo JSONL (Fase 7.5) — só a FUNÇÃO,
 * sem rota HTTP ainda ("Não criar ainda botão público nem rota sem
 * autorização"). Quando a rota existir, será exclusiva de Master Admin
 * (`requireMasterAdmin()`, `Back_end/src/lib/auth-guard.ts`) — este módulo não sabe
 * nada sobre sessão/autorização, só sobre ler arquivo com segurança.
 *
 * Superfície de entrada deliberadamente pequena — `from`/`to` (datas),
 * `level`, `scope`. NUNCA aceita path ou nome de arquivo do chamador: o nome
 * do arquivo é sempre construído aqui dentro (`app-${data}.jsonl`), a partir
 * de uma data já validada por `isValidDateStamp` (`validation.ts`,
 * compartilhado com a listagem em `repository.ts`) — essa forma fixa não tem
 * `/`, `..` nem qualquer caractere que permitisse sair de `LOG_DIR`, então
 * path traversal não é "filtrado", é estruturalmente impossível. Ainda assim,
 * `safeReadDayFile` confere de novo (defesa redundante) que o caminho
 * resolvido continua dentro de `LOG_DIR` antes de ler.
 *
 * Limites (constantes internas, não expostas por env — não pedido nesta
 * etapa): intervalo máximo de datas, bytes e linhas totais. Ultrapassar
 * qualquer um deles é erro controlado (`BadRequestError`), nunca um crash ou
 * uma leitura parcial silenciosa.
 */

import { promises as fs } from "fs";
import path from "path";
import { BadRequestError } from "@backend/lib/api-errors";
import type { LogLevel } from "./types";
import { resolveLogDir } from "./fileSink";
import { isValidDateStamp, isValidLogLevel } from "./validation";

const MAX_EXPORT_RANGE_DAYS = 31;
const MAX_EXPORT_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_EXPORT_LINES = 200_000;

export interface ExportLogsFilters {
  /** Data inicial, inclusive — formato YYYY-MM-DD. */
  from: string;
  /** Data final, inclusive — formato YYYY-MM-DD. */
  to: string;
  level?: LogLevel;
  scope?: string;
}

export interface ExportLogsResult {
  /** Corpo NDJSON — uma linha JSON por evento, já como estava no arquivo. */
  content: string;
  filename: string;
  contentType: "application/x-ndjson";
  lineCount: number;
  byteLength: number;
}

function assertValidDate(value: string, label: string): void {
  if (!isValidDateStamp(value)) {
    throw new BadRequestError(
      `Parâmetro '${label}' inválido — esperado YYYY-MM-DD.`,
    );
  }
}

/** Datas YYYY-MM-DD de `from` até `to`, inclusive, em UTC. */
function enumerateDates(from: string, to: string): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  while (cursor.getTime() <= end.getTime()) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

/** Lê um arquivo do sink com segurança — nunca fora de `logDir`, nunca outro nome. */
async function safeReadDayFile(
  logDir: string,
  dateStamp: string,
): Promise<string | undefined> {
  const fileName = `app-${dateStamp}.jsonl`;
  const resolvedDir = path.resolve(logDir);
  const resolvedFile = path.resolve(resolvedDir, fileName);
  if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
    // Nunca deveria acontecer (dateStamp já validado por regex) — defesa
    // redundante, não um caminho esperado.
    return undefined;
  }
  try {
    return await fs.readFile(resolvedFile, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

function matchesFilters(
  line: string,
  level: LogLevel | undefined,
  scope: string | undefined,
): boolean {
  if (!level && !scope) return true;
  try {
    const parsed = JSON.parse(line) as { level?: string; scope?: string };
    if (level && parsed.level !== level) return false;
    if (scope && parsed.scope !== scope) return false;
    return true;
  } catch {
    // linha corrompida/incompleta — não entra numa exportação filtrada.
    return false;
  }
}

/**
 * Exporta os eventos JSONL no intervalo/filtros pedidos. Lança
 * `BadRequestError` (nunca crasha) para: data inválida, `from` depois de
 * `to`, intervalo maior que `MAX_EXPORT_RANGE_DAYS`, ou resultado maior que
 * `MAX_EXPORT_BYTES`/`MAX_EXPORT_LINES`.
 */
export async function exportLogs(
  filters: ExportLogsFilters,
): Promise<ExportLogsResult> {
  assertValidDate(filters.from, "from");
  assertValidDate(filters.to, "to");
  if (filters.from > filters.to) {
    throw new BadRequestError("'from' não pode ser depois de 'to'.");
  }
  if (filters.level && !isValidLogLevel(filters.level)) {
    throw new BadRequestError(`Level de filtro inválido: '${filters.level}'.`);
  }

  const dates = enumerateDates(filters.from, filters.to);
  if (dates.length > MAX_EXPORT_RANGE_DAYS) {
    throw new BadRequestError(
      `Intervalo máximo de exportação é ${MAX_EXPORT_RANGE_DAYS} dias.`,
    );
  }

  const logDir = resolveLogDir();
  const lines: string[] = [];
  let byteLength = 0;

  for (const dateStamp of dates) {
    const content = await safeReadDayFile(logDir, dateStamp);
    if (!content) continue;

    for (const rawLine of content.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      if (!matchesFilters(line, filters.level, filters.scope)) continue;

      lines.push(line);
      byteLength += Buffer.byteLength(line, "utf8") + 1;

      if (lines.length > MAX_EXPORT_LINES || byteLength > MAX_EXPORT_BYTES) {
        throw new BadRequestError(
          "Exportação excede o limite permitido — refine o intervalo ou os filtros.",
        );
      }
    }
  }

  const content = lines.length ? lines.join("\n") + "\n" : "";
  return {
    content,
    filename: `leadforge-logs-${filters.from}-${filters.to}.jsonl`,
    contentType: "application/x-ndjson",
    lineCount: lines.length,
    byteLength: Buffer.byteLength(content, "utf8"),
  };
}
