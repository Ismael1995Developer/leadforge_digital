/**
 * Logger técnico estruturado (Fase 7). Grava em `TechnicalLogEvent` —
 * deliberadamente separado de `logCommercialEvent`
 * (`Back_end/src/lib/comercial/eventos.ts`), que registra a trilha de NEGÓCIO
 * (proposta→contrato→cobrança), não erro de sistema.
 *
 * Três destinos, cada evento passando pelos mesmos três (exceto banco, que é
 * seletivo — ver política abaixo), todos com o MESMO `requestId`:
 * - console: sempre.
 * - arquivo JSONL (`fileSink.ts`): sempre.
 * - `TechnicalLogEvent` (Postgres): só WARN/ERROR/CRITICAL — INFO fica só em
 *   console + arquivo, não polui o banco com volume de baixo valor.
 *
 * Nunca lança: uma falha ao logar (sanitizar, serializar, gravar em arquivo
 * ou no banco) não pode derrubar o fluxo que chamou o logger — mesmo padrão
 * defensivo de `logCommercialEvent`.
 *
 * Ainda NÃO integrado a todas as ~244 rotas (só a `handleApiError` central e
 * o `onRequestError` do Next usam este logger hoje).
 */

import { randomUUID } from "crypto";
import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { LogLevel, LogInput } from "./types";
import { sanitizeMessage, sanitizeContext, sanitizeStack } from "./sanitize";
import { writeToJsonlFile } from "./fileSink";
import { alertOnCritical } from "./critical-alert";

const PERSISTED_LEVELS: ReadonlySet<LogLevel> = new Set([
  "WARN",
  "ERROR",
  "CRITICAL",
]);

interface SanitizedEntry {
  timestamp: string;
  level: LogLevel;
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
  metadata?: Prisma.InputJsonValue;
}

function writeToConsole(entry: SanitizedEntry): void {
  const line = {
    level: entry.level,
    scope: entry.scope,
    action: entry.action,
    message: entry.message,
    errorName: entry.errorName,
    requestId: entry.requestId,
    path: entry.path,
    method: entry.method,
    statusCode: entry.statusCode,
    tenantId: entry.tenantId,
    space: entry.space,
    userId: entry.userId,
    metadata: entry.metadata,
  };
  if (entry.level === "INFO") console.info("[log]", line);
  else if (entry.level === "WARN") console.warn("[log]", line);
  else console.error("[log]", line, entry.sanitizedStack ?? "");
}

/** JSONL: TODOS os níveis, incluindo INFO — só o banco (`persist`) é seletivo. */
async function writeToFile(entry: SanitizedEntry): Promise<void> {
  try {
    await writeToJsonlFile({
      timestamp: entry.timestamp,
      level: entry.level,
      scope: entry.scope,
      action: entry.action,
      message: entry.message,
      errorName: entry.errorName,
      sanitizedStack: entry.sanitizedStack,
      requestId: entry.requestId,
      path: entry.path,
      method: entry.method,
      statusCode: entry.statusCode,
      tenantId: entry.tenantId,
      space: entry.space,
      userId: entry.userId,
      metadata: entry.metadata,
    });
  } catch (err) {
    // `writeToJsonlFile` já não deveria lançar (contrato do próprio sink) —
    // esta é a mesma defesa em profundidade que `persist` já tem para o
    // banco: uma falha aqui nunca pode impedir o console ou o banco.
    console.error("[observability] falha ao escrever log em arquivo:", err);
  }
}

async function persist(entry: SanitizedEntry): Promise<void> {
  if (!PERSISTED_LEVELS.has(entry.level)) return;
  try {
    await prisma.technicalLogEvent.create({
      data: {
        level: entry.level,
        scope: entry.scope,
        action: entry.action,
        message: entry.message,
        errorName: entry.errorName,
        sanitizedStack: entry.sanitizedStack,
        requestId: entry.requestId,
        path: entry.path,
        method: entry.method,
        statusCode: entry.statusCode,
        tenantId: entry.tenantId,
        space: entry.space,
        userId: entry.userId,
        metadata: entry.metadata,
      },
    });
  } catch (err) {
    console.error("[observability] falha ao persistir log técnico:", err);
  }
}

/** Grava um log técnico — sanitiza, escreve no console e (se WARN+) no banco. */
export async function log(level: LogLevel, input: LogInput): Promise<void> {
  try {
    const err = input.error instanceof Error ? input.error : undefined;
    const message = sanitizeMessage(
      input.message ?? err?.message ?? "(sem mensagem)",
    );
    const metadata = input.metadata
      ? (sanitizeContext(input.metadata) as Prisma.InputJsonValue)
      : undefined;

    const entry: SanitizedEntry = {
      timestamp: new Date().toISOString(),
      level,
      scope: input.scope,
      action: input.action,
      message,
      errorName: err?.name,
      sanitizedStack: sanitizeStack(err?.stack),
      requestId: input.requestId ?? randomUUID(),
      path: input.path,
      method: input.method,
      statusCode: input.statusCode,
      tenantId: input.tenantId,
      space: input.space,
      userId: input.userId,
      metadata,
    };

    writeToConsole(entry);
    await Promise.all([writeToFile(entry), persist(entry)]);
    // CRITICAL também chega a um humano (sino dos donos); o log acima segue
    // sendo o histórico. Nunca lança.
    if (level === "CRITICAL") {
      await alertOnCritical({
        scope: entry.scope,
        action: entry.action,
        requestId: entry.requestId,
        tenantId: entry.tenantId,
        space: entry.space,
      });
    }
  } catch (e) {
    console.error("[observability] falha inesperada no logger:", e);
  }
}

export const logInfo = (input: LogInput) => log("INFO", input);
export const logWarn = (input: LogInput) => log("WARN", input);
export const logError = (input: LogInput) => log("ERROR", input);
export const logCritical = (input: LogInput) => log("CRITICAL", input);
