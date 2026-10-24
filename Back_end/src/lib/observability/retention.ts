/**
 * Retenção e limite de disco do sink JSONL (Fase 7.5) — varredura leve,
 * disparada no "bootstrap" do logger (primeira escrita do processo) e no
 * máximo periodicamente depois disso (`SWEEP_INTERVAL_MS`) — NUNCA a cada
 * `log()` (custo de `readdir`+`stat` por chamada seria inaceitável no hot
 * path). Ver `scheduleRetentionSweep`, chamada (fire-and-forget) de dentro de
 * `fileSink.ts`.
 *
 * Duas políticas, uma única varredura de diretório:
 * 1. Idade: apaga `app-YYYY-MM-DD.jsonl` mais velho que `LOG_RETENTION_DAYS`
 *    (default 14 — conservador para o disco pequeno da VPS).
 * 2. Tamanho total: se ainda estourar `LOG_MAX_TOTAL_MB` (default 250) depois
 *    da idade, apaga os mais antigos primeiro até caber — o arquivo do DIA
 *    ATUAL nunca é candidato a essa remoção (só idade nunca o atinge também,
 *    já que a comparação de data sempre o exclui).
 *
 * Só APAGA arquivo cujo nome bate exatamente com
 * `/^app-\d{4}-\d{2}-\d{2}\.jsonl$/` DENTRO de `LOG_DIR` — nunca nada fora
 * desse padrão ou fora do diretório (checagem redundante em `safeUnlink`).
 * Falha (permissão, disco cheio, etc.) nunca lança nem passa pelo logger de
 * novo — só `console.warn`, sem recursão.
 */

import { promises as fs } from "fs";
import path from "path";

const DEFAULT_RETENTION_DAYS = 14;
const DEFAULT_MAX_TOTAL_MB = 250;
const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h — "no máximo periodicamente por processo"

const FILE_NAME_RE = /^app-(\d{4}-\d{2}-\d{2})\.jsonl$/;

export function resolveRetentionDays(): number {
  const raw = process.env.LOG_RETENTION_DAYS;
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_RETENTION_DAYS;
}

export function resolveMaxTotalBytes(): number {
  const raw = process.env.LOG_MAX_TOTAL_MB;
  const parsed = raw ? Number(raw) : NaN;
  const mb =
    Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_TOTAL_MB;
  return mb * 1024 * 1024;
}

interface LogFileInfo {
  name: string;
  dateStamp: string; // YYYY-MM-DD
  fullPath: string;
  size: number;
}

/** Lista só os arquivos que batem exatamente com app-YYYY-MM-DD.jsonl. */
async function listLogFiles(logDir: string): Promise<LogFileInfo[]> {
  const entries = await fs.readdir(logDir, { withFileTypes: true });
  const files: LogFileInfo[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = FILE_NAME_RE.exec(entry.name);
    if (!match) continue;
    const fullPath = path.join(logDir, entry.name);
    const info = await fs.stat(fullPath);
    files.push({
      name: entry.name,
      dateStamp: match[1],
      fullPath,
      size: info.size,
    });
  }
  return files;
}

function todayDateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Apaga só se o caminho resolvido continuar dentro de `logDir` — defesa
 *  redundante contra qualquer bug futuro que junte um path externo aqui. */
async function safeUnlink(filePath: string, logDir: string): Promise<void> {
  const resolvedDir = path.resolve(logDir);
  const resolvedFile = path.resolve(filePath);
  if (
    resolvedFile !== resolvedDir &&
    !resolvedFile.startsWith(resolvedDir + path.sep)
  ) {
    return;
  }
  try {
    await fs.unlink(resolvedFile);
  } catch (err) {
    console.warn("[observability] falha ao remover log antigo:", err);
  }
}

/** Varredura de retenção + limite de disco. Nunca lança. */
export async function runRetentionSweep(logDir: string): Promise<void> {
  try {
    let files = await listLogFiles(logDir);
    if (files.length === 0) return;

    const today = todayDateStamp();
    const retentionDays = resolveRetentionDays();
    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() - retentionDays);
    const cutoffStamp = cutoff.toISOString().slice(0, 10);

    // 1) idade — o arquivo de hoje nunca é candidato (dateStamp === today
    //    nunca é < cutoffStamp de qualquer forma, mas fica explícito aqui).
    const survivors: LogFileInfo[] = [];
    for (const file of files) {
      if (file.dateStamp !== today && file.dateStamp < cutoffStamp) {
        await safeUnlink(file.fullPath, logDir);
      } else {
        survivors.push(file);
      }
    }
    files = survivors;

    // 2) limite de tamanho total — mais antigos primeiro; o arquivo de hoje
    //    fica fora da lista de candidatos, nunca é removido por este passo.
    const maxBytes = resolveMaxTotalBytes();
    let total = files.reduce((sum, f) => sum + f.size, 0);
    if (total <= maxBytes) return;

    const candidates = files
      .filter((f) => f.dateStamp !== today)
      .sort((a, b) => a.dateStamp.localeCompare(b.dateStamp));

    for (const file of candidates) {
      if (total <= maxBytes) break;
      await safeUnlink(file.fullPath, logDir);
      total -= file.size;
    }

    if (total > maxBytes) {
      console.warn(
        "[observability] limite de disco de logs excedido mesmo após remover todo o histórico — só resta o arquivo do dia atual.",
      );
    }
  } catch (err) {
    console.warn(
      "[observability] falha na varredura de retenção de logs:",
      err,
    );
  }
}

let lastSweepAt: number | null = null;
let sweepInFlight = false;

/**
 * Dispara a varredura em segundo plano, no máximo uma vez a cada
 * `SWEEP_INTERVAL_MS` por processo. A checagem em si é barata (comparação de
 * timestamp) — nunca bloqueia quem chamou (fire-and-forget, sem `await`).
 */
export function scheduleRetentionSweep(logDir: string): void {
  const now = Date.now();
  if (sweepInFlight) return;
  if (lastSweepAt !== null && now - lastSweepAt < SWEEP_INTERVAL_MS) return;

  lastSweepAt = now;
  sweepInFlight = true;
  void runRetentionSweep(logDir).finally(() => {
    sweepInFlight = false;
  });
}
