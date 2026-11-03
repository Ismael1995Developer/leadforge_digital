import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { decryptSession, encryptSession } from "./session-crypto";

/**
 * Arquivo da sessão MTProto de um espaço:
 * `<WPP_SESSIONS_DIR>/telegram/<espaço>/session.enc` (volume `wpp_sessions`).
 *
 * Proteção em camadas: conteúdo cifrado com AES-256-GCM (chave só na
 * variável `TG_SESSION_KEY`, fora do volume), pasta 700 e arquivo 600. O
 * tenant fica em claro nos metadados só para o vínculo ser conferido antes de
 * decifrar; adulterá-lo quebra a decifragem (AAD).
 */

interface SessionFile {
  v: 1;
  tenantId: string;
  sessionId: string;
  savedAt: string;
  data: string;
}

export class SessionUnreadableError extends Error {
  constructor() {
    super("Sessão do Telegram salva não pôde ser lida.");
    this.name = "SessionUnreadableError";
  }
}

export class TelegramSessionStore {
  readonly file: string;

  constructor(
    baseDir: string,
    readonly sessionId: string,
    private readonly key: Buffer,
  ) {
    this.file = path.join(baseDir, "telegram", sessionId, "session.enc");
  }

  exists(): boolean {
    return fs.existsSync(this.file);
  }

  /** Tenant dono da sessão salva, sem decifrar. `null` sem arquivo legível. */
  boundTenant(): string | null {
    return this.readFile()?.tenantId ?? null;
  }

  /** Sessão em texto puro. Lança `SessionUnreadableError` se não decifrar. */
  read(tenantId: string): string {
    const file = this.readFile();
    if (!file || file.tenantId !== tenantId) throw new SessionUnreadableError();
    const plain = decryptSession(file.data, this.key, tenantId, this.sessionId);
    if (plain === null) throw new SessionUnreadableError();
    return plain;
  }

  /** Grava de forma atômica (arquivo temporário + rename), já com 600. */
  write(tenantId: string, session: string): void {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    const content: SessionFile = {
      v: 1,
      tenantId,
      sessionId: this.sessionId,
      savedAt: new Date().toISOString(),
      data: encryptSession(session, this.key, tenantId, this.sessionId),
    };
    const tmp = `${this.file}.${randomBytes(6).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(content), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    fs.chmodSync(this.file, 0o600);
  }

  /**
   * Apaga a sessão. Sobrescreve o conteúdo antes de remover (melhor esforço:
   * em disco com journaling não há garantia) — o que protege de fato é a
   * cifra, cuja chave não está no volume.
   */
  wipe(): void {
    try {
      const size = fs.statSync(this.file).size;
      fs.writeFileSync(this.file, randomBytes(Math.max(size, 1)));
    } catch {
      /* já não existe */
    }
    fs.rmSync(this.file, { force: true });
  }

  private readFile(): SessionFile | null {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<
        SessionFile
      >;
      if (
        parsed.v !== 1 ||
        typeof parsed.tenantId !== "string" ||
        typeof parsed.data !== "string"
      ) {
        return null;
      }
      return parsed as SessionFile;
    } catch {
      return null;
    }
  }
}
