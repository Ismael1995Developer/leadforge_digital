/**
 * Limite de saída SMTP: num processo de teste, o transporte real NÃO nasce.
 *
 * O incidente (2026-09-21): um teste de integração recarregou módulos com
 * `vi.resetModules()`, o módulo novo não enxergou o mock do sender e o
 * `sendEmail` de verdade conectou e ENVIOU pelo provedor, com as credenciais
 * que o Prisma carrega do `.env`. Outro teste (assinatura de contrato) chegava
 * ao `sendEmail` sem mock nenhum.
 *
 * Mock é conveniência do teste, não proteção: basta um arquivo novo que
 * esqueça, um reset de módulos ou um import pelo caminho que não foi mockado.
 * A proteção mora aqui, no código que cria o transporte — um módulo
 * recarregado reexecuta esta checagem, e ela não depende de mock, de `.env` nem
 * de ordem de import. Sem autorização explícita, é recusa.
 *
 * Em produção nada muda: fora do Vitest a checagem é uma leitura de variável.
 * As outras camadas (credenciais neutralizadas e bloqueio de socket) ficam em
 * `test/guard-smtp.ts`.
 *
 * ---- Segunda trava: envio real no SERVIDOR LOCAL de desenvolvimento ----
 *
 * Incidente (2026-09): `npm run dev` local, sem trava nenhuma fora de teste,
 * disparou e-mail real repetidas vezes para o MESMO endereço de teste — o
 * provedor SMTP passou a recusar/travar a conta. A trava acima (`isTestRuntime`)
 * não ajuda aqui: ela só vale DENTRO do Vitest; rodar o servidor local (não é
 * teste, não é produção) sempre teve o SMTP real ligado por padrão.
 *
 * `assertLocalSendingAllowed` cobre exatamente essa lacuna: fora de teste e
 * fora de produção (`NODE_ENV=production` ou `DOCKER=true`), o envio real só
 * acontece com `LOCAL_EMAIL_SENDING_ENABLED=true` explícito no `.env`/`.env.local`.
 * Sem a variável (o padrão), `sendEmail` continua sem lançar — devolve
 * `{ success: false, error }`, como qualquer outra falha de SMTP — e nenhuma
 * conexão de rede é aberta (nem o `verify()`). Em produção este interruptor
 * não existe: a checagem nem roda.
 */

/** Variável que libera o envio real num processo de teste — e o único valor aceito. */
export const REAL_SMTP_TEST_ENV = "LEADFORGE_SMTP_REAL_TEST";
export const REAL_SMTP_TEST_AUTHORIZATION = "autorizo-envio-real";

/**
 * Registro das tentativas barradas, compartilhado com o setup dos testes.
 * Em `globalThis` (e com `Symbol.for`) para sobreviver a `vi.resetModules()`:
 * um módulo recarregado grava no mesmo lugar que o original.
 */
export const SMTP_GUARD_ATTEMPTS = Symbol.for("leadforge.smtp-guard.attempts");

export interface SmtpGuardAttempt {
  /** Onde foi barrada: na criação do transporte ou na abertura do socket. */
  layer: "transport" | "socket";
  /** `host:porta`. Nunca usuário, senha ou destinatário. */
  target: string;
}

type Env = Record<string, string | undefined>;

export class SmtpBlockedError extends Error {
  readonly code = "ESMTPBLOCKED";

  constructor(target: string) {
    super(
      `Envio SMTP real bloqueado em teste (${target}). Mocke "@backend/lib/email/sender" ` +
        `ou injete um transporte falso com createEmailSender({ createTransport }).`,
    );
    this.name = "SmtpBlockedError";
  }
}

export function isTestRuntime(env: Env = process.env): boolean {
  // `NODE_ENV` sozinho não basta: há teste que o troca para "production".
  return (
    Boolean(env.VITEST || env.VITEST_WORKER_ID || env.VITEST_POOL_ID) ||
    env.NODE_ENV === "test"
  );
}

export function recordSmtpGuardAttempt(attempt: SmtpGuardAttempt): void {
  const g = globalThis as { [SMTP_GUARD_ATTEMPTS]?: SmtpGuardAttempt[] };
  (g[SMTP_GUARD_ATTEMPTS] ??= []).push(attempt);
}

/**
 * Lança `SmtpBlockedError` quando o processo é de teste e o envio real não foi
 * autorizado. Chamada ANTES de ler credenciais e de criar o transporte.
 */
export function assertRealSmtpAllowed(env: Env = process.env): void {
  if (!isTestRuntime(env)) return;
  if (env[REAL_SMTP_TEST_ENV] === REAL_SMTP_TEST_AUTHORIZATION) return;
  const target = `${env.SMTP_HOST || "?"}:${env.SMTP_PORT || "?"}`;
  recordSmtpGuardAttempt({ layer: "transport", target });
  throw new SmtpBlockedError(target);
}

/** Variável que liga o envio real no servidor LOCAL de desenvolvimento —
 *  "true" é o único valor que libera. Ausente/qualquer outro valor = envio
 *  desligado (o padrão). Nunca em produção: ver `isLocalDevRuntime`. */
export const LOCAL_EMAIL_SENDING_ENV = "LOCAL_EMAIL_SENDING_ENABLED";
const LOCAL_EMAIL_SENDING_AUTHORIZATION = "true";

/** Servidor local de desenvolvimento: nem teste (`isTestRuntime`), nem
 *  produção/Docker. `DOCKER=true` é o mesmo sinal que `getEnvFileName`
 *  (`lib/env.ts`) já usa para reconhecer o deploy real. */
export function isLocalDevRuntime(env: Env = process.env): boolean {
  if (isTestRuntime(env)) return false;
  if (env.DOCKER === "true") return false;
  if (env.NODE_ENV === "production") return false;
  return true;
}

export class LocalSendingDisabledError extends Error {
  readonly code = "ELOCALSENDDISABLED";

  constructor() {
    super(
      `Envio de e-mail desativado no servidor local. Defina ${LOCAL_EMAIL_SENDING_ENV}=true ` +
        `no .env/.env.local para autorizar o envio real neste ambiente.`,
    );
    this.name = "LocalSendingDisabledError";
  }
}

/**
 * Lança `LocalSendingDisabledError` no servidor local, sem a variável de
 * autorização — antes de `getTransporter` ler credenciais ou abrir conexão
 * (nem o `verify()` roda). Em teste e em produção não interfere: cada um já
 * tem a sua própria decisão (`assertRealSmtpAllowed` acima; produção sempre
 * envia).
 */
export function assertLocalSendingAllowed(env: Env = process.env): void {
  if (!isLocalDevRuntime(env)) return;
  if (env[LOCAL_EMAIL_SENDING_ENV] === LOCAL_EMAIL_SENDING_AUTHORIZATION) {
    return;
  }
  throw new LocalSendingDisabledError();
}
