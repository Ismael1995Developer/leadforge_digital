/**
 * Limitador de SAÍDA para a API Bolten. A doc: "1 requisição por segundo por
 * chave, checado a cada 10 segundos", com todos os recursos no mesmo balde —
 * ou seja, ~10 chamadas por janela de 10 s. Ficamos em 8 por qualquer janela
 * deslizante de 10 s: garantir isso em QUALQUER intervalo de 10 s garante
 * também nas janelas fixas da Bolten, e sobra margem para jitter de rede.
 *
 * `rate-limit.ts` não serve aqui: ele conta tentativas de ENTRADA por chave
 * de cliente e recusa na hora; aqui a chamada espera a vez.
 *
 * Correção sob concorrência: cada `acquire()` entra numa fila de promessas e
 * decide a vaga só quando chega a vez dele — duas chamadas paralelas nunca
 * olham o mesmo estado ao mesmo tempo. A vaga conta no envio, falhe a
 * requisição ou não (a Bolten também conta).
 *
 * Escopo: um processo. A aplicação roda num container só (mesma premissa de
 * `rate-limit.ts`). Quando houver executor agendado, a trava entre processos
 * é dele (advisory lock), não deste arquivo.
 */

import { BoltenError } from "./errors";

export const BOLTEN_MAX_REQUESTS_PER_WINDOW = 8;
export const BOLTEN_RATE_WINDOW_MS = 10_000;
/** Espera máxima na fila antes de desistir — uma rota não fica presa. */
export const BOLTEN_MAX_QUEUE_WAIT_MS = 30_000;

export interface BoltenThrottleOptions {
  maxRequests?: number;
  windowMs?: number;
  maxWaitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export class BoltenThrottle {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxWaitMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Instantes das vagas concedidas dentro da janela atual, em ordem. */
  private readonly grants: number[] = [];
  private queue: Promise<void> = Promise.resolve();
  private cooldownUntil = 0;

  constructor(options: BoltenThrottleOptions = {}) {
    this.maxRequests = options.maxRequests ?? BOLTEN_MAX_REQUESTS_PER_WINDOW;
    this.windowMs = options.windowMs ?? BOLTEN_RATE_WINDOW_MS;
    this.maxWaitMs = options.maxWaitMs ?? BOLTEN_MAX_QUEUE_WAIT_MS;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? realSleep;
  }

  /** Resolve quando a chamada pode sair; rejeita com `RATE_LIMIT` (local). */
  acquire(): Promise<void> {
    const enqueuedAt = this.now();
    const turn = this.queue.then(() => this.takeSlot(enqueuedAt));
    // Uma vez recusada não pode travar quem está atrás na fila.
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  /**
   * A Bolten respondeu 429: ninguém mais chama até a espera passar. As
   * próximas `acquire()` recusam na hora em vez de gastar outra resposta 429.
   */
  coolDown(seconds: number): void {
    this.cooldownUntil = Math.max(
      this.cooldownUntil,
      this.now() + Math.max(0, seconds) * 1000,
    );
  }

  private prune(now: number): void {
    while (this.grants.length > 0 && this.grants[0] + this.windowMs <= now) {
      this.grants.shift();
    }
  }

  private localLimit(waitMs: number): BoltenError {
    return new BoltenError({
      code: "RATE_LIMIT",
      retryable: true,
      retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
      message: "Limite local de requisições à Bolten: tente mais tarde.",
    });
  }

  private async takeSlot(enqueuedAt: number): Promise<void> {
    let now = this.now();
    if (now < this.cooldownUntil) {
      throw this.localLimit(this.cooldownUntil - now);
    }
    this.prune(now);
    while (this.grants.length >= this.maxRequests) {
      const waitMs = this.grants[0] + this.windowMs - now;
      if (now - enqueuedAt + waitMs > this.maxWaitMs) {
        throw this.localLimit(waitMs);
      }
      await this.sleep(waitMs);
      now = this.now();
      this.prune(now);
    }
    this.grants.push(now);
  }
}

/**
 * Um limitador por PROCESSO, não por módulo: o Next pode carregar este
 * arquivo em mais de um bundle no mesmo servidor, e dois limitadores
 * dividiriam a mesma chave — mesmo motivo do `globalThis` em `prisma.ts`.
 */
const GLOBAL_KEY = Symbol.for("leadforge.bolten.throttle");

export function getSharedBoltenThrottle(): BoltenThrottle {
  const store = globalThis as unknown as Record<symbol, BoltenThrottle>;
  store[GLOBAL_KEY] ??= new BoltenThrottle();
  return store[GLOBAL_KEY];
}
