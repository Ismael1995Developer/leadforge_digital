/**
 * Cliente MTProto falso para os testes do módulo Telegram (sem rede). Imita
 * o que importa do GramJS: QR renovado, senha pedida de novo quando errada,
 * cancelamento ao destruir o cliente.
 */

import { randomBytes } from "node:crypto";
import {
  TgClientError,
  type QrLoginHandlers,
  type TgClientFactory,
  type TgClientPort,
  type TgUser,
} from "./client-port";
import type { TgPrivateText } from "./private-message";
import type { TelegramConfig } from "./config";

export const USER: TgUser = { id: "777", name: "Conta Teste", username: "conta_teste" };

export interface FakeBehavior {
  connectError?: unknown;
  getMeError?: unknown;
  logOutError?: unknown;
  sendError?: unknown;
  history?: TgPrivateText[];
}

export class FakeTgClient implements TgClientPort {
  destroyed = false;
  loggedOut = false;
  handlers: QrLoginHandlers | null = null;
  private finish: ((user: TgUser) => void) | null = null;
  private failLogin: ((err: unknown) => void) | null = null;
  /** Sessão que o login "autoriza" (o GramJS devolveria a chave de auth). */
  savedSession = `sessao-secreta-${randomBytes(8).toString("hex")}`;
  private watcher: ((message: TgPrivateText) => void) | null = null;
  sent: { peerId: string; text: string }[] = [];

  constructor(
    readonly session: string,
    readonly behavior: FakeBehavior,
  ) {}

  async connect(): Promise<void> {
    if (this.behavior.connectError) throw this.behavior.connectError;
  }

  loginWithQr(handlers: QrLoginHandlers): Promise<TgUser> {
    this.handlers = handlers;
    return new Promise<TgUser>((resolve, reject) => {
      this.finish = resolve;
      this.failLogin = reject;
    });
  }

  /** Emite um token de QR, como o `auth.exportLoginToken`. */
  emitQr(token = randomBytes(16)): Buffer {
    this.handlers?.onQr(token, Date.now() + 30_000);
    return token;
  }

  /** Alguém escaneou. Com `password`, a conta tem senha de duas etapas. */
  async scan(opts: { password?: string } = {}): Promise<void> {
    if (!opts.password) {
      this.finish?.(USER);
      return;
    }
    for (;;) {
      let typed: string;
      try {
        typed = await this.handlers!.password();
      } catch (err) {
        this.failLogin?.(err);
        return;
      }
      if (typed === opts.password) {
        this.finish?.(USER);
        return;
      }
      this.handlers!.onPasswordInvalid();
    }
  }

  failWith(err: unknown): void {
    this.failLogin?.(err);
  }

  async getMe(): Promise<TgUser> {
    if (this.behavior.getMeError) throw this.behavior.getMeError;
    return USER;
  }

  async logOut(): Promise<void> {
    if (this.behavior.logOutError) throw this.behavior.logOutError;
    this.loggedOut = true;
  }

  saveSession(): string {
    return this.savedSession;
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.watcher = null;
    this.failLogin?.(new TgClientError("NETWORK"));
  }

  watchPrivateTexts(onMessage: (message: TgPrivateText) => void): void {
    this.watcher = onMessage;
  }

  emitPrivate(message: TgPrivateText): void {
    this.watcher?.(message);
  }

  async recentPrivateTexts(): Promise<TgPrivateText[]> {
    return this.behavior.history ?? [];
  }

  async sendPrivateText(
    peerId: string,
    text: string,
  ): Promise<{ id: string; sentAt: number }> {
    if (this.behavior.sendError) throw this.behavior.sendError;
    this.sent.push({ peerId, text });
    return { id: "42", sentAt: 1_700_000_000 };
  }
}

/** Fábrica que registra cada cliente criado; `behavior` pode mudar entre chamadas. */
export function fakeFactory(behavior: FakeBehavior = {}) {
  const clients: FakeTgClient[] = [];
  const factory: TgClientFactory = async (session) => {
    const client = new FakeTgClient(session, { ...behavior });
    clients.push(client);
    return client;
  };
  return {
    factory,
    clients,
    behavior,
    last: () => clients[clients.length - 1]!,
  };
}

export function testConfig(
  overrides: Partial<TelegramConfig> = {},
): TelegramConfig {
  return {
    enabled: true,
    problems: [],
    apiId: 12345,
    apiHash: "0123456789abcdef0123456789abcdef",
    sessionKey: randomBytes(32),
    allowedSessions: ["marketing", "solar"],
    ...overrides,
  };
}

/** Espera uma condição (estado assíncrono), sem dormir à toa. */
export async function until(
  check: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("condição não atingida");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Erro como o GramJS lança (RPCError com `errorMessage`). */
export function rpcError(errorMessage: string, seconds?: number): Error {
  return Object.assign(new Error(errorMessage), { errorMessage, seconds });
}
