/**
 * Fila cifrada de mensagens ainda não confirmadas pelo Nest.
 * O texto fica só dentro de `outbox.enc`, com AAD próprio. O log não lê o arquivo.
 */

import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { logger } from "../logger";
import { decryptOutbox, encryptOutbox } from "./session-crypto";
import type { TgPrivateText } from "./private-message";

export interface OutboxItem extends TgPrivateText {
  tenantId: string;
  attempts: number;
  notBefore: number;
}

interface Envelope {
  v: 1;
  tenantId: string;
  sessionId: string;
  savedAt: string;
  data: string;
}

const PEER = /^[0-9]{1,20}$/;

function isItem(value: unknown): value is OutboxItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<OutboxItem>;
  return (
    typeof item.tenantId === "string" &&
    typeof item.id === "string" &&
    PEER.test(item.id) &&
    typeof item.peerId === "string" &&
    PEER.test(item.peerId) &&
    typeof item.out === "boolean" &&
    typeof item.sentAt === "number" &&
    typeof item.text === "string" &&
    item.text.length > 0 &&
    item.text.length <= 4096 &&
    typeof item.attempts === "number" &&
    typeof item.notBefore === "number"
  );
}

export class TelegramOutboxStore {
  readonly file: string;

  constructor(
    directory: string,
    private readonly sessionId: string,
    private readonly key: Buffer,
  ) {
    this.file = path.join(directory, "outbox.enc");
  }

  read(): { tenantId: string; items: OutboxItem[] } | null {
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      this.unreadable();
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<Envelope>;
      if (
        parsed.v !== 1 ||
        typeof parsed.tenantId !== "string" ||
        parsed.sessionId !== this.sessionId ||
        typeof parsed.data !== "string"
      ) {
        this.unreadable();
        return null;
      }
      const plain = decryptOutbox(
        parsed.data,
        this.key,
        parsed.tenantId,
        this.sessionId,
      );
      if (plain === null) {
        this.unreadable();
        return null;
      }
      const items = JSON.parse(plain) as unknown;
      if (!Array.isArray(items)) {
        this.unreadable();
        return null;
      }
      return { tenantId: parsed.tenantId, items: items.filter(isItem) };
    } catch {
      this.unreadable();
      return null;
    }
  }

  write(tenantId: string, items: OutboxItem[]): void {
    if (items.length === 0) {
      this.wipe();
      return;
    }
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    const content: Envelope = {
      v: 1,
      tenantId,
      sessionId: this.sessionId,
      savedAt: new Date().toISOString(),
      data: encryptOutbox(JSON.stringify(items), this.key, tenantId, this.sessionId),
    };
    const tmp = `${this.file}.${randomBytes(6).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(content), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    fs.chmodSync(this.file, 0o600);
  }

  wipe(): void {
    try {
      const size = fs.statSync(this.file).size;
      fs.writeFileSync(this.file, randomBytes(Math.max(size, 1)));
    } catch {
      /* já não existe */
    }
    fs.rmSync(this.file, { force: true });
  }

  private unreadable(): void {
    logger.warn({ tgSession: this.sessionId }, "fila do Telegram ilegível");
  }
}
