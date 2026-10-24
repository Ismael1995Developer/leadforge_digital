/**
 * Sink de log em arquivo JSONL (Fase 7.4) — uma linha JSON por evento, para
 * consulta local (humano ou IA) sem depender do banco. Node/server-only
 * (`fs`) — nunca importar este módulo de um caminho que possa ser bundlado
 * pro Edge (ver guarda em `Front_End/src/instrumentation.ts`).
 *
 * Caminho configurável via `LOG_DIR` (default `.leadforge-logs/` — seguro
 * para dev, já no `.gitignore`). Nome do arquivo é diário
 * (`app-YYYY-MM-DD.jsonl`), com a data tirada do TIMESTAMP DO EVENTO (não de
 * um `new Date()` fresco no momento da escrita) — a escrita é enfileirada e
 * assíncrona, então poderia executar do outro lado da virada do dia.
 *
 * Nunca `appendFileSync` (bloquearia o event loop a cada log). Escritas são
 * serializadas por um encadeamento de promises por processo — `fs.appendFile`
 * não garante atomicidade entre chamadas concorrentes do Node, então sem essa
 * fila duas escritas quase simultâneas poderiam intercalar bytes na mesma
 * linha.
 *
 * Falha (diretório não pode ser criado, disco cheio, permissão) nunca lança:
 * cai em fallback de `console.error` direto — NUNCA chama o logger de novo
 * (`log`/`logError`/etc.), pra não arriscar recursão.
 *
 * Cada escrita também dispara `scheduleRetentionSweep` (fire-and-forget,
 * throttled — ver `retention.ts`): é assim que a varredura de retenção/limite
 * de disco roda "no bootstrap do logger e no máximo periodicamente", sem
 * nunca fazer `readdir`/`stat` no hot path de cada log.
 */

import { promises as fs } from "fs";
import path from "path";
import { scheduleRetentionSweep } from "./retention";

const DEFAULT_LOG_DIR = ".leadforge-logs";

export function resolveLogDir(): string {
  const configured = process.env.LOG_DIR?.trim();
  return configured || DEFAULT_LOG_DIR;
}

function dateStampFromTimestamp(timestamp: string): string {
  const parsed = new Date(timestamp);
  const iso = Number.isNaN(parsed.getTime())
    ? new Date().toISOString()
    : parsed.toISOString();
  return iso.slice(0, 10);
}

export interface FileSinkEntry {
  timestamp: string;
  level: string;
  scope: string;
  action?: string;
  message: string;
  errorName?: string;
  sanitizedStack?: string;
  requestId: string;
  path?: string;
  method?: string;
  statusCode?: number;
  tenantId?: string;
  space?: string;
  userId?: string;
  metadata?: unknown;
}

// Fila global do processo — todas as escritas (mesmo em dias/arquivos
// diferentes) passam por aqui em sequência, garantindo que nenhuma linha
// fique intercalada com outra.
let writeQueue: Promise<void> = Promise.resolve();

async function ensureDirAndAppend(
  logDir: string,
  fileName: string,
  line: string,
): Promise<void> {
  await fs.mkdir(logDir, { recursive: true });
  await fs.appendFile(path.join(logDir, fileName), line, "utf8");
}

/** Grava um evento já sanitizado como uma linha JSONL. Nunca lança. */
export async function writeToJsonlFile(
  entry: FileSinkEntry,
  logDir: string = resolveLogDir(),
): Promise<void> {
  let line: string;
  let fileName: string;
  try {
    line = JSON.stringify(entry) + "\n";
    fileName = `app-${dateStampFromTimestamp(entry.timestamp)}.jsonl`;
  } catch (err) {
    console.error("[observability] falha ao serializar log em arquivo:", err);
    return;
  }

  scheduleRetentionSweep(logDir);

  const task = writeQueue.then(() =>
    ensureDirAndAppend(logDir, fileName, line),
  );
  // A fila em si nunca pode travar por causa de uma falha — só a promise
  // retornada pra este chamador carrega o erro.
  writeQueue = task.catch(() => undefined);

  try {
    await task;
  } catch (err) {
    console.error("[observability] falha ao escrever log em arquivo:", err);
  }
}
