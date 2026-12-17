/**
 * Origem que o agendador interno usa para chamar as rotas `api/cron/*` do
 * próprio servidor. Compartilhada entre a volta do agendador (`runner.ts`) e
 * o disparo na hora (`trigger.ts`), para que os dois cheguem à mesma rota.
 */
export function internalSchedulerBaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  return (
    env.INTERNAL_SCHEDULER_BASE_URL ?? `http://127.0.0.1:${env.PORT ?? "3000"}`
  ).replace(/\/+$/, "");
}
