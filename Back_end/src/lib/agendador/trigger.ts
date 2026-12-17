/**
 * Disparo NA HORA de uma rotina do agendador, sem esperar a próxima volta.
 *
 * Uso: o cliente abre um chamado e o ticket deve nascer na fila da LeadForge
 * logo em seguida, não em até 5 minutos. A rota do cliente SaaS não pode
 * criar o ticket ela mesma (trava `test/tenant-scope.arch.test.ts`, regra 4):
 * ela só pede ao servidor que rode a rotina da agência, pelo mesmo caminho do
 * agendador (`POST /api/cron/:key` com o `x-cron-secret`). A regra continua
 * só na rota de cron, que é idempotente e tem trava por pedido; a volta normal
 * do agendador segue como reserva se este disparo falhar.
 *
 * Liga só quando o agendador está ligado (`INTERNAL_SCHEDULER=on` e
 * `CRON_SECRET`): um `npm run dev` contra uma cópia do banco continua sem
 * disparar nada, como no agendador.
 */

import { logWarn } from "@backend/lib/observability/logger";
import { internalSchedulerBaseUrl } from "./base-url";
import { SCHEDULED_JOBS } from "./jobs";

/** A rotina que transforma os chamados do cliente SaaS em Ticket. */
export const SUPPORT_TICKETS_JOB = "saas-suporte-materializar";

/** O ticket é criado em segundos; folga para fila de conexão. */
export const TRIGGER_TIMEOUT_MS = 60_000;

type Env = Record<string, string | undefined>;

/** O disparo na hora segue o mesmo interruptor do agendador. */
export function triggerEnabled(env: Env = process.env): boolean {
  return env.INTERNAL_SCHEDULER === "on" && Boolean(env.CRON_SECRET);
}

/**
 * Chama a rota da rotina agora. `true` = a rota respondeu 2xx. Nunca lança:
 * falha só vai para o log técnico (sem a resposta, que pode ter dado de
 * cliente), e a próxima volta do agendador cobre.
 */
export async function triggerScheduledJobNow(
  key: string,
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!triggerEnabled(env)) return false;
  if (!SCHEDULED_JOBS.some((job) => job.key === key)) return false;
  let status: number | null = null;
  let error: string | null = null;
  try {
    const res = await fetchImpl(
      `${internalSchedulerBaseUrl(env)}/api/cron/${key}`,
      {
        method: "POST",
        headers: { "x-cron-secret": env.CRON_SECRET as string },
        signal: AbortSignal.timeout(TRIGGER_TIMEOUT_MS),
      },
    );
    await res.text().catch(() => "");
    if (res.ok) return true;
    status = res.status;
    error = `HTTP ${res.status}`;
  } catch (e) {
    const timeout =
      e instanceof Error &&
      (e.name === "TimeoutError" || e.name === "AbortError");
    error = timeout ? "timeout" : "falha de rede";
  }
  await logWarn({
    scope: "agendador",
    action: "trigger-failed",
    message: "Disparo na hora falhou; a próxima volta do agendador cobre.",
    metadata: { job: key, status, error },
  }).catch(() => undefined);
  return false;
}

/** Agenda uma tarefa para depois da resposta: nas rotas, o `after` do Next. */
export type DeferTask = (task: () => Promise<unknown>) => void;

/**
 * Pede que os chamados pendentes virem ticket logo DEPOIS da resposta ao
 * cliente, quando o pedido já está gravado. A rota passa o `after` do Next
 * (o Back_end não importa `next/server`, trava `test/architecture.test.ts`).
 * Se `defer` lançar (fora de uma requisição: script, teste), dispara solto.
 * Nunca lança nem atrasa a resposta.
 */
export function queueSupportTicketsNow(
  defer: DeferTask,
  env: Env = process.env,
): void {
  if (!triggerEnabled(env)) return;
  const run = () => triggerScheduledJobNow(SUPPORT_TICKETS_JOB, env);
  try {
    defer(run);
  } catch {
    void run();
  }
}
