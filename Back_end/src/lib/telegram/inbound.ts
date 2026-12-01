/**
 * Update do Telegram (bot de ATENDIMENTO) → `InboundMessage` neutro do núcleo
 * de canais. Regra pura: sem banco, sem rede, sem log, sem tenant/espaço —
 * quem chama já sabe de qual conta veio o update e decide o resto.
 *
 * Só entra mensagem PRIVADA de uma pessoa: `update.message` com
 * `chat.type === "private"`, remetente que não é bot e `from.id === chat.id`.
 * Grupo, canal, bot, edição e qualquer outro tipo de update viram `ignored`
 * (com o motivo); payload fora do contrato vira `invalid`. Nunca lança.
 *
 * O que fica de fora de propósito:
 * - `entities`/`caption_entities` (inclusive `text_link`, que esconde uma URL
 *   atrás de um texto): o texto sai PURO, como foi digitado — nada aqui gera
 *   HTML nem interpreta formatação;
 * - mídia: só metadados declarados e o `file_id` opaco. Nenhum download,
 *   nenhum `file_path`, nenhuma URL de arquivo (a URL do Telegram contém o
 *   token do bot);
 * - o update bruto: só o subconjunto validado sai daqui;
 * - nome e @usuário são EXIBIÇÃO. A identidade é `chat.id` — e
 *   `User.telegramChatId` (vínculo da equipe, outro bot) não é consultado.
 *
 * Limpeza de texto: os sanitizadores existentes não servem aqui —
 * `tickets/closure.ts` arrasta `@backend/lib/api` (next/server, logger) e o domínio de
 * Tickets; `planejamento-editorial/sanitize.ts` remove blocos de código para
 * o prompt da IA, o que adulteraria a mensagem do cliente. Esta só tira o que
 * não pode ser gravado ou exibido com segurança (NUL e demais controles,
 * surrogate solto) e preserva o resto.
 */

import { z } from "zod";
import type {
  ChannelMessageType,
  InboundContactDisplay,
  InboundMediaMetadata,
  InboundMessage,
} from "@backend/lib/channels/inbound";
import {
  TELEGRAM_MAX_TEXT,
  telegramChatSchema,
  telegramUpdateIdSchema,
} from "./updates";

// ---------------------------------------------------------------------------
// Resultado
// ---------------------------------------------------------------------------

export type TelegramInboundIgnoreReason =
  /** Edição de mensagem já recebida — não reescreve histórico nesta fase. */
  | "edited_message"
  /** Post de canal (`channel_post`/`edited_channel_post`). */
  | "channel_post"
  /** Qualquer outro tipo de update (callback, membro, enquete...). */
  | "unsupported_update"
  /** Grupo, supergrupo ou canal. */
  | "not_private"
  | "bot_sender"
  /** Sem remetente, ou remetente diferente do chat privado. */
  | "sender_mismatch"
  /** Sem texto útil e sem conteúdo reconhecido. */
  | "empty_message";

export type TelegramInboundResult =
  | { kind: "message"; updateId: number; message: InboundMessage }
  | { kind: "ignored"; updateId: number; reason: TelegramInboundIgnoreReason }
  /** Fora do contrato. `stage` diz onde — nunca o conteúdo. */
  | { kind: "invalid"; stage: "update" | "message" | "content" };

// ---------------------------------------------------------------------------
// Contrato aceito (o resto do payload é descartado pelo Zod)
// ---------------------------------------------------------------------------

/** Maior epoch (s) que ainda vira uma `Date` válida. */
const MAX_DATE_SECONDS = 8_640_000_000_000;
/** Teto do que se aceita BRUTO num campo de exibição antes de limpar. */
const MAX_RAW_DISPLAY = 1024;
const MAX_NAME = 128;
const MAX_FILE_NAME = 255;

const envelopeSchema = z.looseObject({
  update_id: telegramUpdateIdSchema,
  message: z.unknown().optional(),
});

/** O suficiente para decidir se a mensagem entra — antes do conteúdo. */
const headSchema = z.object({
  message_id: z.number().int().positive().safe(),
  date: z.number().int().positive().max(MAX_DATE_SECONDS),
  chat: telegramChatSchema,
  from: z
    .object({
      id: z.number().int().safe(),
      is_bot: z.boolean(),
      first_name: z.string().max(MAX_RAW_DISPLAY),
      last_name: z.string().max(MAX_RAW_DISPLAY).optional(),
      username: z.string().max(MAX_RAW_DISPLAY).optional(),
    })
    .optional(),
});

/** `file_id` do Telegram: base64 de URL. Nada fora disso passa. */
const fileRefSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/);
const countSchema = z.number().int().nonnegative().safe();
const rawMime = z.string().max(MAX_RAW_DISPLAY).optional();
const rawFileName = z.string().max(MAX_RAW_DISPLAY).optional();

const photoSizeSchema = z.object({
  file_id: fileRefSchema,
  width: countSchema,
  height: countSchema,
  file_size: countSchema.optional(),
});
/** `video` e `animation`. */
const visualSchema = z.object({
  file_id: fileRefSchema,
  width: countSchema,
  height: countSchema,
  duration: countSchema,
  mime_type: rawMime,
  file_name: rawFileName,
  file_size: countSchema.optional(),
});

/** Teto do Telegram em unidades UTF-16 (`String.length`). */
function fitsTelegramText(value: string): boolean {
  return value.length <= TELEGRAM_MAX_TEXT;
}

const contentSchema = z.object({
  // Texto do Telegram tem 1 a 4096 unidades UTF-16. O `.max()` do Zod 4.6
  // conta ponto de código, então um emoji de 2 unidades passaria do teto.
  text: z
    .string()
    .min(1)
    .max(TELEGRAM_MAX_TEXT)
    .refine(fitsTelegramText)
    .optional(),
  // Legenda: o teto de ENVIO do bot é 1024, mas conta Premium manda maior —
  // limitar a 1024 descartaria mensagem legítima de cliente. O teto é o da
  // mensagem.
  caption: z
    .string()
    .max(TELEGRAM_MAX_TEXT)
    .refine(fitsTelegramText)
    .optional(),
  photo: z.array(photoSizeSchema).min(1).max(32).optional(),
  animation: visualSchema.optional(),
  video: visualSchema.optional(),
  video_note: z
    .object({
      file_id: fileRefSchema,
      length: countSchema,
      duration: countSchema,
      file_size: countSchema.optional(),
    })
    .optional(),
  audio: z
    .object({
      file_id: fileRefSchema,
      duration: countSchema,
      mime_type: rawMime,
      file_name: rawFileName,
      file_size: countSchema.optional(),
    })
    .optional(),
  voice: z
    .object({
      file_id: fileRefSchema,
      duration: countSchema,
      mime_type: rawMime,
      file_size: countSchema.optional(),
    })
    .optional(),
  document: z
    .object({
      file_id: fileRefSchema,
      mime_type: rawMime,
      file_name: rawFileName,
      file_size: countSchema.optional(),
    })
    .optional(),
  sticker: z
    .object({
      file_id: fileRefSchema,
      width: countSchema,
      height: countSchema,
      file_size: countSchema.optional(),
    })
    .optional(),
});

type TelegramContent = z.infer<typeof contentSchema>;

/**
 * Conteúdo que uma PESSOA mandou e que esta fase não decodifica: entra como
 * `other` (sem dados), para o atendente saber que algo chegou em vez de a
 * mensagem sumir.
 */
const UNSUPPORTED_CONTENT_KEYS = [
  "location",
  "venue",
  "contact",
  "poll",
  "dice",
  "game",
  "story",
  "invoice",
  "paid_media",
] as const;

// ---------------------------------------------------------------------------
// Limpeza
// ---------------------------------------------------------------------------

/** C0 (menos \t e \n), DEL e C1. Inclui o NUL, que o Postgres não grava em
 *  TEXT — um update com ele derrubaria a gravação e o Telegram repetiria. */
const CONTROL_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
/** Marcas e isolamentos bidirecionais — invertem a leitura de um nome. */
const BIDI_RE = /[؜‎‏‪-‮⁦-⁩]/g;
const USERNAME_RE = /^[A-Za-z0-9_]{4,32}$/;
/** type/subtype (RFC 6838), já em minúsculas. */
const MIME_RE =
  /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

/** Conteúdo: só tira o que não se grava/exibe com segurança. */
function cleanContent(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").replace(CONTROL_RE, "").toWellFormed();
}

/** Exibição: uma linha, sem bidi, cortada por ponto de código (nunca no meio
 *  de um emoji). Vazio vira ausente. */
function cleanDisplay(raw: string, max: number): string | undefined {
  const flat = cleanContent(raw)
    .replace(BIDI_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  const cut = Array.from(flat).slice(0, max).join("").trim();
  return cut || undefined;
}

function cleanMime(raw: string | undefined): string | undefined {
  const value = raw?.trim().toLowerCase();
  return value && MIME_RE.test(value) ? value : undefined;
}

/** Só o nome-base: um `../../x` vira `x`. */
function cleanFileName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const base = raw.split(/[\\/]/).pop() ?? "";
  return cleanDisplay(base, MAX_FILE_NAME);
}

function media(fields: {
  fileRef: string;
  mimeType?: string;
  fileName?: string;
  fileSize?: number;
  durationSeconds?: number;
  width?: number;
  height?: number;
}): InboundMediaMetadata {
  // Sem chaves `undefined`: a saída é a mesma byte a byte num replay.
  const out: InboundMediaMetadata = { fileRef: fields.fileRef };
  if (fields.mimeType !== undefined) out.mimeType = fields.mimeType;
  if (fields.fileName !== undefined) out.fileName = fields.fileName;
  if (fields.fileSize !== undefined) out.fileSize = fields.fileSize;
  if (fields.durationSeconds !== undefined)
    out.durationSeconds = fields.durationSeconds;
  if (fields.width !== undefined) out.width = fields.width;
  if (fields.height !== undefined) out.height = fields.height;
  return out;
}

// ---------------------------------------------------------------------------
// Mapeamento
// ---------------------------------------------------------------------------

type MappedContent = {
  type: ChannelMessageType;
  text: string;
  media?: InboundMediaMetadata;
};

function mapContent(
  c: TelegramContent,
  rawMessage: Record<string, unknown>,
): MappedContent | null {
  if (c.text !== undefined) return { type: "text", text: cleanContent(c.text) };

  const caption = c.caption === undefined ? "" : cleanContent(c.caption);
  const text = caption.trim() ? caption : "";

  if (c.photo) {
    // O Telegram manda vários tamanhos da mesma foto; vale o maior.
    const largest = c.photo.reduce((best, p) =>
      p.width * p.height >= best.width * best.height ? p : best,
    );
    return {
      type: "image",
      text,
      media: media({
        fileRef: largest.file_id,
        fileSize: largest.file_size,
        width: largest.width,
        height: largest.height,
      }),
    };
  }
  // `animation` vem ANTES de `document`: o Telegram preenche os dois num GIF.
  const visual = c.animation ?? c.video;
  if (visual) {
    return {
      type: "video",
      text,
      media: media({
        fileRef: visual.file_id,
        mimeType: cleanMime(visual.mime_type),
        fileName: cleanFileName(visual.file_name),
        fileSize: visual.file_size,
        durationSeconds: visual.duration,
        width: visual.width,
        height: visual.height,
      }),
    };
  }
  if (c.video_note) {
    return {
      type: "video",
      text,
      media: media({
        fileRef: c.video_note.file_id,
        fileSize: c.video_note.file_size,
        durationSeconds: c.video_note.duration,
        width: c.video_note.length,
        height: c.video_note.length,
      }),
    };
  }
  if (c.audio) {
    return {
      type: "audio",
      text,
      media: media({
        fileRef: c.audio.file_id,
        mimeType: cleanMime(c.audio.mime_type),
        fileName: cleanFileName(c.audio.file_name),
        fileSize: c.audio.file_size,
        durationSeconds: c.audio.duration,
      }),
    };
  }
  if (c.voice) {
    return {
      type: "audio",
      text,
      media: media({
        fileRef: c.voice.file_id,
        mimeType: cleanMime(c.voice.mime_type),
        fileSize: c.voice.file_size,
        durationSeconds: c.voice.duration,
      }),
    };
  }
  if (c.document) {
    return {
      type: "document",
      text,
      media: media({
        fileRef: c.document.file_id,
        mimeType: cleanMime(c.document.mime_type),
        fileName: cleanFileName(c.document.file_name),
        fileSize: c.document.file_size,
      }),
    };
  }
  if (c.sticker) {
    return {
      type: "sticker",
      text,
      media: media({
        fileRef: c.sticker.file_id,
        fileSize: c.sticker.file_size,
        width: c.sticker.width,
        height: c.sticker.height,
      }),
    };
  }
  if (UNSUPPORTED_CONTENT_KEYS.some((key) => key in rawMessage)) {
    return { type: "other", text };
  }
  return null;
}

function contactDisplay(from: {
  first_name: string;
  last_name?: string;
  username?: string;
}): InboundContactDisplay {
  const out: InboundContactDisplay = {};
  const name = cleanDisplay(
    [from.first_name, from.last_name].filter(Boolean).join(" "),
    MAX_NAME,
  );
  if (name) out.name = name;
  if (from.username && USERNAME_RE.test(from.username)) {
    out.handle = from.username;
  }
  return out;
}

function ignoredUpdateReason(
  update: Record<string, unknown>,
): TelegramInboundIgnoreReason {
  if ("edited_message" in update) return "edited_message";
  if ("channel_post" in update || "edited_channel_post" in update) {
    return "channel_post";
  }
  return "unsupported_update";
}

/**
 * Update cru (já autenticado pelo webhook) → mensagem neutra, `ignored` com
 * o motivo, ou `invalid`. Determinística: o mesmo update produz sempre o
 * mesmo resultado (é o que torna o replay inofensivo mais adiante).
 */
export function parseTelegramInboundUpdate(
  raw: unknown,
): TelegramInboundResult {
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) return { kind: "invalid", stage: "update" };
  const update = envelope.data;
  const updateId = update.update_id;

  if (update.message === undefined) {
    return { kind: "ignored", updateId, reason: ignoredUpdateReason(update) };
  }

  const head = headSchema.safeParse(update.message);
  if (!head.success) return { kind: "invalid", stage: "message" };
  const { message_id, date, chat, from } = head.data;

  if (chat.type !== "private") {
    return { kind: "ignored", updateId, reason: "not_private" };
  }
  if (from?.is_bot) return { kind: "ignored", updateId, reason: "bot_sender" };
  if (!from || from.id !== chat.id) {
    return { kind: "ignored", updateId, reason: "sender_mismatch" };
  }

  const content = contentSchema.safeParse(update.message);
  if (!content.success) return { kind: "invalid", stage: "content" };

  const mapped = mapContent(
    content.data,
    update.message as Record<string, unknown>,
  );
  if (!mapped || (mapped.type === "text" && !mapped.text.trim())) {
    return { kind: "ignored", updateId, reason: "empty_message" };
  }

  const identity = String(chat.id);
  const message: InboundMessage = {
    externalId: String(message_id),
    conversationExternalId: identity,
    contactExternalId: identity,
    sentAt: new Date(date * 1000),
    type: mapped.type,
    text: mapped.text,
    contactDisplay: contactDisplay(from),
  };
  if (mapped.media) message.media = mapped.media;
  return { kind: "message", updateId, message };
}
