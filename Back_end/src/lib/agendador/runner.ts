/**
 * Agendador interno — o relógio que dispara as rotas de `api/cron/*` de
 * dentro do próprio servidor, no lugar do n8n (ver `jobs.ts`).
 *
 * Desenho:
 * - Uma volta por minuto. Para cada rotina, a ocorrência mais recente do
 *   horário (`lastOccurrence`); se ela ainda não foi coberta, a rotina roda.
 * - Trava por compare-and-swap em `ScheduledJobRun`: duas instâncias (ou dois
 *   deploys sobrepostos) nunca rodam a mesma ocorrência. A trava expira
 *   sozinha (`LEASE_MS`) se o processo morrer no meio.
 * - Chama a ROTA por HTTP local, com o `x-cron-secret` de sempre — a regra
 *   continua só na rota, e o resultado é idêntico ao do n8n. As rotinas já são
 *   idempotentes por desenho (feitas para replay do n8n); a trava evita só o
 *   trabalho em dobro.
 * - Falha (HTTP não-2xx, rede, timeout) não avança a ocorrência: vai para o
 *   log técnico e tenta de novo em `RETRY_AFTER_FAILURE_MS`.
 * - Não guarda nem loga a resposta da rota: ela pode trazer dado de cliente.
 *
 * Liga só com `INTERNAL_SCHEDULER=on` (e `CRON_SECRET`), nunca no build —
 * desligado por padrão para que um `npm run dev` contra uma cópia do banco
 * nunca dispare e-mail ou cobrança de verdade.
 */

import { hostname } from "os";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { logError } from "@backend/lib/observability/logger";
import { SCHEDULED_JOBS, type ScheduledJob } from "./jobs";
import { lastOccurrence } from "./schedule";

/** Maior `maxDuration` das rotas é 60 s; folga para fila de conexão. */
export const JOB_TIMEOUT_MS = 120_000;
/** Trava de uma execução em curso — maior que o timeout, com folga. */
export const LEASE_MS = 5 * 60_000;
export const RETRY_AFTER_FAILURE_MS = 10 * 60_000;
export const TICK_MS = 60_000;
/** Espera o servidor terminar de subir antes da primeira volta. */
const FIRST_TICK_DELAY_MS = 30_000;

export interface RunnerDeps {
  /** Origem do próprio servidor, ex.: http://127.0.0.1:3000 */
  baseUrl: string;
  secret: string;
  /** Identifica a instância dona da trava. */
  owner: string;
  now?: () => Date;
  fetchImpl?: typeof fetch;
}

export type JobOutcome = "skipped" | "ok" | "failed";

/**
 * Reserva a ocorrência para esta instância. `true` = pode rodar. Só reserva
 * se não houver trava viva E a ocorrência ainda não tiver sido coberta.
 */
export async function claimJob(
  job: string,
  occurrence: Date,
  now: Date,
  owner: string,
): Promise<boolean> {
  try {
    await prisma.scheduledJobRun.upsert({
      where: { job },
      create: { job },
      update: {},
    });
  } catch (error) {
    // Outra instância criou a linha no mesmo instante — segue para o CAS.
    const duplicate =
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002";
    if (!duplicate) throw error;
  }
  const claimed = await prisma.scheduledJobRun.updateMany({
    where: {
      job,
      AND: [
        { OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] },
        {
          OR: [
            { lastScheduledFor: null },
            { lastScheduledFor: { lt: occurrence } },
          ],
        },
      ],
    },
    data: {
      lockedUntil: new Date(now.getTime() + LEASE_MS),
      lockedBy: owner,
      lastStartedAt: now,
    },
  });
  return claimed.count === 1;
}

async function callRoute(
  job: ScheduledJob,
  deps: RunnerDeps,
): Promise<{ ok: boolean; status: number | null; error: string | null }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${deps.baseUrl}/api/cron/${job.key}`, {
      method: "POST",
      headers: { "x-cron-secret": deps.secret },
      signal: AbortSignal.timeout(JOB_TIMEOUT_MS),
    });
    // Consome o corpo só para liberar a conexão — nunca guarda nem loga.
    await res.text().catch(() => "");
    return {
      ok: res.ok,
      status: res.status,
      error: res.ok ? null : `HTTP ${res.status}`,
    };
  } catch (error) {
    const timeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      ok: false,
      status: null,
      error: timeout ? "timeout" : "falha de rede",
    };
  }
}

/** Uma volta: roda, em sequência, as rotinas cuja ocorrência venceu. */
export async function runDueJobs(
  deps: RunnerDeps,
  jobs: readonly ScheduledJob[] = SCHEDULED_JOBS,
): Promise<Array<{ job: string; outcome: JobOutcome }>> {
  const clock = deps.now ?? (() => new Date());
  const results: Array<{ job: string; outcome: JobOutcome }> = [];

  for (const job of jobs) {
    const now = clock();
    const occurrence = lastOccurrence(job.schedule, now);
    if (!(await claimJob(job.key, occurrence, now, deps.owner))) {
      results.push({ job: job.key, outcome: "skipped" });
      continue;
    }

    const startedMs = Date.now();
    const r = await callRoute(job, deps);
    const finishedAt = clock();
    const base = {
      lastFinishedAt: finishedAt,
      lastHttpStatus: r.status,
      lastDurationMs: Date.now() - startedMs,
      lockedBy: null,
    };

    if (r.ok) {
      await prisma.scheduledJobRun.updateMany({
        where: { job: job.key, lockedBy: deps.owner },
        data: {
          ...base,
          lastScheduledFor: occurrence,
          lastStatus: "OK",
          lastError: null,
          lockedUntil: null,
        },
      });
      results.push({ job: job.key, outcome: "ok" });
      continue;
    }

    // A ocorrência NÃO avança; `lockedUntil` vira o recuo até a próxima
    // tentativa.
    await prisma.scheduledJobRun.updateMany({
      where: { job: job.key, lockedBy: deps.owner },
      data: {
        ...base,
        lastStatus: "FAILED",
        lastError: r.error,
        lockedUntil: new Date(finishedAt.getTime() + RETRY_AFTER_FAILURE_MS),
      },
    });
    await logError({
      scope: "agendador",
      action: "job-failed",
      message: `Rotina ${job.key} falhou (${r.error}); nova tentativa em 10 min.`,
      statusCode: r.status ?? undefined,
      metadata: { job: job.key, occurrence: occurrence.toISOString() },
    });
    results.push({ job: job.key, outcome: "failed" });
  }
  return results;
}

declare global {
  // Um agendador por processo, mesmo com o módulo recarregado.
  var __lfInternalScheduler: boolean | undefined;
}

/**
 * Liga o agendador neste processo. Devolve `false` (e não faz nada) se não
 * estiver habilitado, se faltar `CRON_SECRET`, durante o `next build` ou se já
 * estiver ligado.
 */
export function startInternalScheduler(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.INTERNAL_SCHEDULER !== "on") return false;
  if (env.NEXT_PHASE === "phase-production-build") return false;
  const secret = env.CRON_SECRET;
  if (!secret) {
    console.warn(
      "[agendador] INTERNAL_SCHEDULER=on, mas CRON_SECRET não está configurado — agendador desligado.",
    );
    return false;
  }
  if (globalThis.__lfInternalScheduler) return false;
  globalThis.__lfInternalScheduler = true;

  const deps: RunnerDeps = {
    baseUrl: (
      env.INTERNAL_SCHEDULER_BASE_URL ??
      `http://127.0.0.1:${env.PORT ?? "3000"}`
    ).replace(/\/+$/, ""),
    secret,
    owner: `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`,
  };

  let busy = false;
  const tick = async () => {
    if (busy) return; // volta anterior ainda rodando
    busy = true;
    try {
      await runDueJobs(deps);
    } catch (error) {
      await logError({ scope: "agendador", action: "tick-failed", error });
    } finally {
      busy = false;
    }
  };
  setTimeout(() => {
    void tick();
    setInterval(() => void tick(), TICK_MS).unref();
  }, FIRST_TICK_DELAY_MS).unref();

  console.info(
    `[agendador] ligado: ${SCHEDULED_JOBS.length} rotinas, chamando ${deps.baseUrl}`,
  );
  return true;
}
