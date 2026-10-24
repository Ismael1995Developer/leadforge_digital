/**
 * Nenhum teste fala com o SMTP REAL.
 *
 * O incidente que motivou isto: o `.env` do desenvolvedor tem as credenciais do
 * SMTP de produção, e o cliente Prisma carrega o `.env` para `process.env` ao
 * ser instanciado. Um teste que, por qualquer caminho, alcance o `sendEmail`
 * de verdade — um módulo recarregado com `vi.resetModules()` que perde o mock,
 * um mock esquecido num arquivo novo, um fluxo que envia e-mail e nunca foi
 * mockado (a assinatura de contrato) — abre conexão com o provedor e ENVIA. Foi
 * assim que uma suíte de integração acionou o servidor real.
 *
 * O mesmo raciocínio de `guard-database.ts`: em vez de confiar que cada teste
 * lembre de mockar, o setup global torna o envio real IMPOSSÍVEL. São três
 * travas independentes — cada uma sozinha já barra o envio:
 *
 *   1. Ambiente (`neutralizeSmtp`): host no loopback, porta 1, e credenciais
 *      DEFINIDAS e vazias. Definidas porque o Prisma não sobrescreve variável
 *      que já existe — é isso que impede o `.env` de trazê-las de volta.
 *   2. Transporte (`Back_end/src/lib/email/smtp-guard.ts`): num processo do Vitest o
 *      sender não cria o transporte real sem autorização explícita. Mora no
 *      código de produção, então vale mesmo num módulo recarregado.
 *   3. Socket (`installSmtpNetworkGuard`): nenhuma conexão TCP/TLS às portas
 *      SMTP sai deste processo, venha de qual biblioteca vier.
 *
 * E uma checagem: toda tentativa barrada fica registrada, e o setup reprova o
 * teste que chegou ao limite sem mock (`assertNoSmtpGuardAttempts`). Barrar
 * sem avisar esconderia o mock que faltou.
 *
 * Por que não um host "que nunca resolve" (`smtp.invalid`): resolver leva
 * segundos (medido: ~3 s nesta máquina Windows) e cada envio esquecido passava
 * a estourar o timeout dos testes que o disparam. Recusar localmente mantém o
 * teste rápido e a falha, imediata.
 */

import net from "node:net";
import {
  REAL_SMTP_TEST_ENV,
  SMTP_GUARD_ATTEMPTS,
  SmtpBlockedError,
  recordSmtpGuardAttempt,
  type SmtpGuardAttempt,
} from "@backend/lib/email/smtp-guard";

export const DEAD_SMTP_HOST = "127.0.0.1";
export const DEAD_SMTP_PORT = "1";

/** Tudo o que pode carregar credencial de SMTP (ver `Back_end/src/lib/email/config.ts`). */
export const SMTP_CREDENTIAL_KEYS = [
  "SMTP_USER",
  "SMTP_PASS",
  "EMAIL_USER",
  "EMAIL_PASSWORD",
] as const;

/**
 * Portas barradas no socket: as de SMTP e a porta morta da trava 1 — uma
 * conexão a ela também é tentativa de envio, e precisa aparecer no registro.
 */
export const BLOCKED_SMTP_PORTS: ReadonlySet<number> = new Set([
  Number(DEAD_SMTP_PORT),
  25,
  465,
  587,
  2525,
]);

/**
 * Trava 1. Tem que rodar ANTES de o Prisma carregar o `.env`: variável já
 * definida não é sobrescrita por ele, e é isso que faz a trava valer.
 */
export function neutralizeSmtp(env: Record<string, string | undefined>): void {
  env.SMTP_HOST = DEAD_SMTP_HOST;
  env.SMTP_PORT = DEAD_SMTP_PORT;
  env.SMTP_SECURE = "true";
  // Vazias, não apagadas: apagada, o Prisma a repõe com o valor do `.env`.
  // Vazias também é o que o CI tem — sem credencial nenhuma.
  for (const key of SMTP_CREDENTIAL_KEYS) env[key] = "";
  // A autorização de envio real não vale na suíte comum, nem vinda do `.env`.
  env[REAL_SMTP_TEST_ENV] = "";
}

const GUARDED = Symbol.for("leadforge.smtp-guard.net-guarded");

type Connect = typeof net.Socket.prototype.connect & { [GUARDED]?: true };

/** Destino de `socket.connect(...)` em qualquer das formas aceitas pelo Node. */
function connectTarget(args: unknown[]): { host?: string; port?: number } {
  // `net.connect()`/`tls.connect()` normalizam os argumentos num array.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const toPort = (v: unknown) => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };
  if (first && typeof first === "object") {
    const o = first as { host?: unknown; port?: unknown; path?: unknown };
    if (o.path !== undefined) return {}; // pipe/IPC: não é rede
    return {
      host: typeof o.host === "string" ? o.host : undefined,
      port: toPort(o.port),
    };
  }
  return {
    port: toPort(first),
    host: typeof args[1] === "string" ? args[1] : undefined,
  };
}

/**
 * Trava 3. Envolve `net.Socket.prototype.connect` — por onde passam
 * `net.connect`, `tls.connect` e, portanto, o nodemailer e qualquer outra
 * biblioteca. Conexão a porta SMTP vira erro assíncrono ANTES de sair do
 * processo (sem DNS, sem TCP); o resto segue intocado (Postgres, servidores
 * locais de teste).
 *
 * Atribuição direta, não `vi.spyOn`: `vi.restoreAllMocks()` não a desfaz.
 * Idempotente: o setup roda a cada arquivo, no mesmo processo.
 */
export function installSmtpNetworkGuard(): void {
  const proto = net.Socket.prototype;
  const current = proto.connect as Connect;
  if (current[GUARDED]) return;

  const guarded = function (this: net.Socket, ...args: unknown[]) {
    const { host, port } = connectTarget(args);
    if (port !== undefined && BLOCKED_SMTP_PORTS.has(port)) {
      const target = `${host ?? "localhost"}:${port}`;
      recordSmtpGuardAttempt({ layer: "socket", target });
      const error = new SmtpBlockedError(target);
      // Como uma recusa de conexão: o erro chega pelo evento, depois de quem
      // chamou registrar os handlers.
      process.nextTick(() => this.destroy(error));
      return this;
    }
    return (current as (...a: unknown[]) => net.Socket).apply(this, args);
  } as unknown as Connect;
  guarded[GUARDED] = true;
  proto.connect = guarded;
}

export function isSmtpNetworkGuardInstalled(): boolean {
  return Boolean((net.Socket.prototype.connect as Connect)[GUARDED]);
}

/** Devolve e ESVAZIA o registro de tentativas barradas (travas 2 e 3). */
export function takeSmtpGuardAttempts(): SmtpGuardAttempt[] {
  const g = globalThis as { [SMTP_GUARD_ATTEMPTS]?: SmtpGuardAttempt[] };
  const attempts = g[SMTP_GUARD_ATTEMPTS] ?? [];
  g[SMTP_GUARD_ATTEMPTS] = [];
  return attempts;
}

/**
 * Reprova quem chegou ao limite de saída SMTP. Nada saiu — as travas
 * seguraram —, mas o teste dependia delas no lugar de um mock, e um mock que
 * falta hoje é o envio real de amanhã, se alguma trava regredir.
 *
 * Teste que PROVA a trava consome o registro com `takeSmtpGuardAttempts()`.
 */
export function assertNoSmtpGuardAttempts(where: string): void {
  const attempts = takeSmtpGuardAttempts();
  if (attempts.length === 0) return;
  const targets = [...new Set(attempts.map((a) => `${a.layer} ${a.target}`))];
  throw new Error(
    `[smtp-guard] ${where} tentou alcançar o SMTP ${attempts.length}x ` +
      `(${targets.join(", ")}). Nada saiu: a trava barrou. Mocke ` +
      `"@backend/lib/email/sender" (e registre de novo com vi.doMock depois de ` +
      `vi.resetModules), ou injete um transporte falso com createEmailSender.`,
  );
}
