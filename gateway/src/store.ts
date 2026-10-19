import fs from "node:fs";
import path from "node:path";
import type { WaChat, WaContact, WaMessage, WaReaction } from "./types";

/** Default do cache por conversa; sobreponível por `WPP_MAX_MESSAGES_PER_CHAT`. */
export const MAX_MESSAGES_PER_CHAT = 100;
const SAVE_DEBOUNCE_MS = 1000;

/**
 * Copia o objeto sem as chaves de valor `undefined` — para que um spread
 * (`{...prev, ...patch}`) mescle de verdade em vez de apagar o que já existia
 * com os campos ausentes do patch.
 */
function stripUndefined<T extends object>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) out[key] = item;
  }
  return out as T;
}

/**
 * Mensagem gravada sem conteúdo conhecido — tipicamente a que o WhatsApp
 * entregou antes de conseguir decifrar. Ela ainda pode ganhar o conteúdo real
 * (ver `replacePlaceholder`); qualquer outra mensagem é imutável no conteúdo.
 */
export function isPlaceholder(m: WaMessage): boolean {
  return m.type === "other" && !m.text && !m.deleted;
}

interface Persisted {
  chats: WaChat[];
  contacts: WaContact[];
  messages: Record<string, WaMessage[]>;
  customNames?: Record<string, string>;
}

/**
 * Cache leve por sessão (conversas, contatos e mensagens recentes) persistido em
 * um único JSON no volume. Sem dependência nativa — suficiente para poucos
 * números. Se o histórico crescer, dá para trocar por SQLite/Postgres sem mudar
 * a interface pública.
 */
export class SessionStore {
  private chats = new Map<string, WaChat>();
  private contacts = new Map<string, WaContact>();
  private messages = new Map<string, WaMessage[]>();
  /** Nomes customizados por jid — sobrepõem o nome do WhatsApp em `upsertChat`. */
  private customNames = new Map<string, string>();
  private saveTimer: NodeJS.Timeout | null = null;
  private readonly file: string;

  /**
   * `maxMessagesPerChat` mantém o store desacoplado do env (os testes o
   * instanciam direto) — quem sabe do ambiente é `WaSession`.
   */
  constructor(
    private readonly dir: string,
    private readonly maxMessagesPerChat: number = MAX_MESSAGES_PER_CHAT,
  ) {
    this.file = path.join(dir, "store.json");
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.file)) return;
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as Persisted;
      for (const c of raw.chats ?? []) this.chats.set(c.id, c);
      for (const c of raw.contacts ?? []) this.contacts.set(c.id, c);
      for (const [jid, msgs] of Object.entries(raw.messages ?? {})) {
        this.messages.set(jid, msgs);
      }
      for (const [jid, name] of Object.entries(raw.customNames ?? {})) {
        this.customNames.set(jid, name);
      }
    } catch {
      /* store corrompido → começa vazio */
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
      const data: Persisted = {
        chats: [...this.chats.values()],
        contacts: [...this.contacts.values()],
        messages: Object.fromEntries(this.messages),
        customNames: Object.fromEntries(this.customNames),
      };
      fs.writeFileSync(this.file, JSON.stringify(data));
    } catch {
      /* ignora falha de disco */
    }
  }

  contactName(jid: string): string | undefined {
    const c = this.contacts.get(jid);
    return c?.name || c?.notify;
  }

  /**
   * Salva o contato mesclando por cima do que já existe. Campos `undefined`
   * são ignorados (não apagam o que já sabíamos): o `contacts.update` do
   * Baileys costuma trazer só um dos campos, e sobrescrever com `undefined`
   * fazia o nome sumir — a conversa voltava a se chamar pelo número.
   */
  upsertContact(contact: WaContact): void {
    const prev = this.contacts.get(contact.id);
    this.contacts.set(contact.id, {
      ...prev,
      ...stripUndefined(contact),
      id: contact.id,
    });
    this.scheduleSave();
  }

  getChat(jid: string): WaChat | undefined {
    return this.chats.get(jid);
  }

  /**
   * Salva a conversa e devolve a versão realmente gravada — quem chama deve
   * usar o retorno ao publicar no SSE/sync, senão o painel e o Postgres
   * recebem uma versão sem o apelido e sem as flags (era assim que fixar/
   * silenciar/arquivar sumia sozinho a cada mensagem nova).
   *
   * Duas regras de mesclagem:
   * - o nome customizado sempre prevalece sobre o nome recém-calculado do
   *   WhatsApp (pushName/contato);
   * - flags de exibição (silenciada/fixada/arquivada) não vêm do WhatsApp,
   *   são nossas — só mudam quando explicitamente informadas.
   */
  upsertChat(chat: WaChat): WaChat {
    const prev = this.chats.get(chat.id);
    const custom = this.customNames.get(chat.id);
    const finalChat: WaChat = {
      ...prev,
      ...stripUndefined(chat),
      ...(custom ? { name: custom, customName: custom } : {}),
    };
    this.chats.set(chat.id, finalChat);
    this.scheduleSave();
    return finalChat;
  }

  /**
   * Define (nome não-vazio) ou remove (`""`) o nome customizado da conversa.
   * Ao remover, `fallbackName` (calculado por quem chama, com acesso ao
   * pushName/contato) é usado como o nome "de volta ao normal".
   */
  setChatCustomName(
    jid: string,
    customName: string,
    fallbackName: string,
  ): WaChat | undefined {
    const trimmed = customName.trim();
    if (trimmed) this.customNames.set(jid, trimmed);
    else this.customNames.delete(jid);

    const chat = this.chats.get(jid);
    if (!chat) return undefined;
    const updated: WaChat = {
      ...chat,
      name: trimmed || fallbackName,
      customName: trimmed || undefined,
    };
    this.chats.set(jid, updated);
    this.scheduleSave();
    return updated;
  }

  getChats(): WaChat[] {
    return [...this.chats.values()].sort((a, b) => b.timestamp - a.timestamp);
  }

  /** Contatos individuais com nome/notify, ordenados por nome. */
  getContacts(): WaContact[] {
    return [...this.contacts.values()]
      .filter((c) => c.id.endsWith("@s.whatsapp.net") && (c.name || c.notify))
      .sort((a, b) =>
        (a.name || a.notify || a.id).localeCompare(b.name || b.notify || b.id),
      );
  }

  getMessages(jid: string, limit = 50): WaMessage[] {
    const all = this.messages.get(jid) ?? [];
    return all.slice(-limit);
  }

  getMessageById(jid: string, id: string): WaMessage | undefined {
    return this.messages.get(jid)?.find((m) => m.id === id);
  }

  /** Adiciona a mensagem (dedup por id) e devolve `true` se era nova. */
  addMessage(msg: WaMessage): boolean {
    const list = this.messages.get(msg.chatId) ?? [];
    if (list.some((m) => m.id === msg.id)) return false;
    list.push(msg);
    list.sort((a, b) => a.timestamp - b.timestamp);
    if (list.length > this.maxMessagesPerChat) {
      list.splice(0, list.length - this.maxMessagesPerChat);
    }
    this.messages.set(msg.chatId, list);
    this.scheduleSave();
    return true;
  }

  /**
   * Atualiza o status de entrega de uma mensagem já conhecida (só avança —
   * nunca regride, já que updates podem chegar fora de ordem). Devolve a
   * mensagem atualizada, ou `undefined` se ela não está mais no cache (ex.:
   * mais antiga que o limite por conversa).
   */
  updateMessageStatus(jid: string, id: string, status: number): WaMessage | undefined {
    const list = this.messages.get(jid);
    const msg = list?.find((m) => m.id === id);
    if (!msg) return undefined;
    if (msg.ackStatus !== undefined && status <= msg.ackStatus) return msg;
    msg.ackStatus = status;
    this.scheduleSave();
    return msg;
  }

  /**
   * Recibo que voltou por OUTRO endereço do mesmo contato (`@lid` × número)
   * do que o usado no envio: procura a mensagem enviada por nós só pelo id,
   * em todas as conversas. Ids de envio são aleatórios; se houver mais de uma
   * mensagem enviada com o mesmo id, não arrisca e devolve `undefined`.
   */
  updateSentMessageStatusById(
    id: string,
    status: number,
  ): WaMessage | undefined {
    let found: WaMessage | undefined;
    for (const list of this.messages.values()) {
      for (const msg of list) {
        if (msg.id !== id || !msg.fromMe) continue;
        if (found) return undefined;
        found = msg;
      }
    }
    return found
      ? this.updateMessageStatus(found.chatId, id, status)
      : undefined;
  }

  /**
   * A mesma mensagem chegou de novo, agora com conteúdo, depois de ter sido
   * gravada como placeholder (`type: "other"` sem texto) — é o que acontece
   * quando o WhatsApp entrega antes de conseguir decifrar e reenvia em
   * seguida com o mesmo id. Troca só o conteúdo; status de entrega, reações
   * e autoria ficam. Devolve a mensagem atualizada, ou `undefined` se a
   * existente não era placeholder (reentrega comum: nada muda).
   */
  replacePlaceholder(msg: WaMessage): WaMessage | undefined {
    const existing = this.getMessageById(msg.chatId, msg.id);
    if (!existing || !isPlaceholder(existing) || msg.type === "other") {
      return undefined;
    }
    const { ackStatus, reactions } = existing;
    Object.assign(existing, stripUndefined(msg), { ackStatus, reactions });
    this.scheduleSave();
    return existing;
  }

  /** Aplica a edição feita por quem enviou: novo texto/legenda e `editedAt`. */
  editMessage(
    jid: string,
    id: string,
    text: string,
    editedAt: number,
  ): WaMessage | undefined {
    const msg = this.getMessageById(jid, id);
    if (!msg || msg.deleted) return undefined;
    if (msg.editedAt !== undefined && editedAt <= msg.editedAt) return msg;
    msg.text = text;
    msg.editedAt = editedAt;
    this.scheduleSave();
    return msg;
  }

  /**
   * Marca uma mensagem como apagada (local ou revogada para todos — a
   * distinção de chamar o revoke no WhatsApp é feita por quem chama). Zera o
   * conteúdo exibível; a UI mostra "Mensagem apagada" quando `deleted`.
   */
  markDeleted(jid: string, id: string): WaMessage | undefined {
    const msg = this.getMessageById(jid, id);
    if (!msg) return undefined;
    msg.deleted = true;
    msg.text = "";
    msg.mimetype = undefined;
    msg.fileName = undefined;
    this.scheduleSave();
    return msg;
  }

  /**
   * Define (ou remove, se `emoji` vazio) a reação de um participante a uma
   * mensagem. Cada participante tem no máximo uma reação ativa por vez —
   * igual ao comportamento real do WhatsApp.
   */
  setReaction(
    jid: string,
    id: string,
    participantKey: string,
    fromMe: boolean,
    emoji: string,
  ): WaMessage | undefined {
    const msg = this.getMessageById(jid, id);
    if (!msg) return undefined;
    const reactions = (msg.reactions ?? []).filter(
      (r) => (r.participant ?? (r.fromMe ? "__me__" : jid)) !== participantKey,
    );
    if (emoji) reactions.push({ emoji, fromMe, participant: participantKey });
    msg.reactions = reactions;
    this.scheduleSave();
    return msg;
  }

  markRead(jid: string): WaChat | undefined {
    const chat = this.chats.get(jid);
    if (chat && chat.unread !== 0) {
      chat.unread = 0;
      this.chats.set(jid, chat);
      this.scheduleSave();
    }
    return chat;
  }

  /** Marca como não lida (pelo menos 1) — sem esperar mensagem nova de verdade. */
  markUnread(jid: string): WaChat | undefined {
    const chat = this.chats.get(jid);
    if (chat && chat.unread === 0) {
      chat.unread = 1;
      this.chats.set(jid, chat);
      this.scheduleSave();
    }
    return chat;
  }

  /** Ajusta flags de exibição da conversa (silenciar/fixar/arquivar). */
  setChatFlags(
    jid: string,
    patch: Partial<Pick<WaChat, "muted" | "pinned" | "archived">>,
  ): WaChat | undefined {
    const chat = this.chats.get(jid);
    if (!chat) return undefined;
    const updated = { ...chat, ...patch };
    this.chats.set(jid, updated);
    this.scheduleSave();
    return updated;
  }

  /** Remove a conversa e seu histórico do cache local — não apaga no WhatsApp. */
  deleteChat(jid: string): boolean {
    const had = this.chats.delete(jid);
    this.messages.delete(jid);
    this.customNames.delete(jid);
    if (had) this.scheduleSave();
    return had;
  }

  clear(): void {
    this.chats.clear();
    this.contacts.clear();
    this.messages.clear();
    this.customNames.clear();
    try {
      if (fs.existsSync(this.file)) fs.rmSync(this.file);
    } catch {
      /* ignora */
    }
  }
}
