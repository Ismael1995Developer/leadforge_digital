import path from "node:path";
import { env } from "../env";
import { logger } from "../logger";
import { TelegramAccount, type TelegramTiming } from "./account";
import type { TgClientFactory } from "./client-port";
import {
  loadTelegramConfig,
  telegramConfigTouched,
  type TelegramConfig,
} from "./config";
import { TelegramDelivery } from "./delivery-queue";
import { createGramJsFactory } from "./gramjs-client";
import { postTelegramMessages } from "./sync-client";
import { TelegramSessionStore } from "./session-store";
import type { TgAccountState } from "./types";

/** Registro das contas do Telegram (uma por espaço de `TG_ALLOWED_SESSIONS`). */
export class TelegramManager {
  private accounts = new Map<string, TelegramAccount>();
  private queues = new Map<string, TelegramDelivery>();

  constructor(
    private readonly config: TelegramConfig,
    private readonly createClient: TgClientFactory | null,
    private readonly sessionsDir: string = env.sessionsDir,
    private readonly timing?: Partial<TelegramTiming>,
  ) {}

  get enabled(): boolean {
    return this.config.enabled && this.createClient !== null;
  }

  isAllowed(id: string): boolean {
    return this.config.allowedSessions.includes(id);
  }

  get(id: string): TelegramAccount {
    let account = this.accounts.get(id);
    if (!account) {
      if (!this.createClient || !this.isAllowed(id)) {
        throw new Error("Conta do Telegram não permitida.");
      }
      const queue = new TelegramDelivery({
        directory: path.join(this.sessionsDir, "telegram", id),
        sessionId: id,
        key: this.config.sessionKey,
        post: postTelegramMessages,
      });
      queue.start();
      this.queues.set(id, queue);
      account = new TelegramAccount(id, {
        store: new TelegramSessionStore(
          this.sessionsDir,
          id,
          this.config.sessionKey,
        ),
        createClient: this.createClient,
        timing: this.timing,
        onPrivateMessages: (input) => queue.submit(input),
        onSessionWiped: () => queue.discard(),
      });
      this.accounts.set(id, account);
    }
    return account;
  }

  /** Estados das contas visíveis para o tenant (as de outro tenant somem). */
  states(tenantId: string): TgAccountState[] {
    if (!this.enabled) return [];
    return this.config.allowedSessions
      .map((id) => this.get(id))
      .filter((account) => account.canAccess(tenantId))
      .map((account) => account.state());
  }

  /** Boot: retoma as contas com sessão salva. Nunca lança. */
  async resume(): Promise<void> {
    if (!this.enabled) return;
    for (const id of this.config.allowedSessions) {
      await this.get(id).resumeOnBoot();
    }
  }

  shutdown(): void {
    for (const account of this.accounts.values()) account.shutdown();
    for (const queue of this.queues.values()) queue.shutdown();
  }
}

export function createTelegramManager(): TelegramManager {
  const config = loadTelegramConfig();
  if (!config.enabled && telegramConfigTouched()) {
    logger.warn(
      { invalid: config.problems },
      "Telegram desligado: variáveis ausentes ou inválidas",
    );
  }
  return new TelegramManager(
    config,
    config.enabled ? createGramJsFactory(config) : null,
  );
}
