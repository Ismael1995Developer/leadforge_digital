import fs from "node:fs";
import path from "node:path";
import type { WAMessage } from "@whiskeysockets/baileys";

/** Conteúdo (proto) de uma mensagem — o que o `getMessage` do Baileys devolve. */
export type MessageContent = NonNullable<WAMessage["message"]>;

/**
 * Quantas mensagens enviadas ficam guardadas. O pedido de reenvio do WhatsApp
 * chega quando o aparelho de destino volta a ficar online — pode ser horas
 * depois, e depois de muita mensagem recebida no meio.
 */
export const SENT_MESSAGE_CAP = 1000;
const SAVE_DEBOUNCE_MS = 1000;
const FILE_NAME = "sent-messages.json";
/** Marca de bytes no JSON: o proto tem campos binários (chave de mídia, hash, miniatura). */
const BYTES_TAG = "__bytes";

/**
 * Dois formatos chegam aqui:
 * - instância de `proto.Message` (o que o `sendMessage` do Baileys devolve):
 *   o `toJSON` do protobufjs já converte bytes em base64 e 64 bits em
 *   string — formatos que o `encode` aceita de volta;
 * - objeto simples com `Buffer`/`Uint8Array`: sem esta conversão o bytes
 *   viraria `{type, data}`/`{"0": …}` e o reenvio sairia com o campo vazio.
 *   `function` (não arrow) de propósito: `this[key]` é o valor ORIGINAL — o
 *   `Buffer` já chega em `value` convertido pelo próprio `toJSON`.
 */
function replacer(
  this: Record<string, unknown>,
  key: string,
  value: unknown,
): unknown {
  const original = this[key];
  if (original instanceof Uint8Array) {
    return { [BYTES_TAG]: Buffer.from(original).toString("base64") };
  }
  return value;
}

function reviver(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const encoded = (value as Record<string, unknown>)[BYTES_TAG];
  if (typeof encoded === "string" && Object.keys(value).length === 1) {
    return Buffer.from(encoded, "base64");
  }
  return value;
}

/**
 * Conteúdo das mensagens que NÓS enviamos, por id, persistido no volume da
 * sessão — é o que responde ao pedido de reenvio do WhatsApp (`getMessage`)
 * mesmo depois de um restart do gateway. Mesmo padrão do `SessionStore`
 * (JSON na pasta da sessão, gravação com debounce, arquivo corrompido =
 * começa vazio), em arquivo próprio: lá ficam os DTOs que vão pro Postgres;
 * aqui, o proto bruto, com bytes.
 */
export class SentMessageCache {
  private readonly entries = new Map<string, MessageContent>();
  private readonly file: string;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly dir: string,
    private readonly cap: number = SENT_MESSAGE_CAP,
  ) {
    this.file = path.join(dir, FILE_NAME);
    this.load();
  }

  get(id: string): MessageContent | undefined {
    return this.entries.get(id);
  }

  set(id: string, content: MessageContent): void {
    // Reinsere no fim: a ordem do Map é a ordem de despejo (mais antiga primeiro).
    this.entries.delete(id);
    this.entries.set(id, content);
    this.trim();
    this.scheduleSave();
  }

  /** Grava agora o que estiver pendente — chamado no desligamento do processo. */
  flush(): void {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.persist();
  }

  /** Esquece tudo (reset/logout da sessão: as mensagens antigas não valem mais). */
  clear(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.entries.clear();
    try {
      if (fs.existsSync(this.file)) fs.rmSync(this.file);
    } catch {
      /* ignora */
    }
  }

  private trim(): void {
    while (this.entries.size > this.cap) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) return;
      this.entries.delete(oldest);
    }
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.file)) return;
      const parsed = JSON.parse(
        fs.readFileSync(this.file, "utf8"),
        reviver,
      ) as Array<[string, MessageContent]>;
      for (const [id, content] of parsed) this.entries.set(id, content);
      this.trim();
    } catch {
      /* arquivo corrompido → começa vazio */
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.persist();
    }, SAVE_DEBOUNCE_MS);
  }

  private persist(): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(
        this.file,
        JSON.stringify([...this.entries], replacer),
      );
    } catch {
      /* ignora falha de disco */
    }
  }
}
