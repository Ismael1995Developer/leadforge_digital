/**
 * Update do Telegram → InboundMessage — regra pura (sem banco, sem rede, sem
 * log). Os mocks abaixo REPROVAM o arquivo na importação se o mapeador passar
 * a depender de Prisma, da Bot API ou do logger.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboundMessage } from "@backend/lib/channels/inbound";

vi.mock("@backend/lib/prisma", () => {
  throw new Error("o mapeador do Telegram não pode importar o Prisma");
});
vi.mock("@backend/lib/telegram/bot-api", () => {
  throw new Error("o mapeador do Telegram não pode importar a Bot API");
});
vi.mock("@backend/lib/observability/logger", () => {
  throw new Error("o mapeador do Telegram não pode logar");
});

const { parseTelegramInboundUpdate } = await import("./inbound");

const CHAT_ID = 987654321;
const DATE = 1_760_000_000;

function privateUpdate(
  message: Record<string, unknown> = {},
  overrides: { updateId?: number; from?: unknown; chat?: unknown } = {},
) {
  return {
    update_id: overrides.updateId ?? 5001,
    message: {
      message_id: 42,
      date: DATE,
      chat: overrides.chat ?? {
        id: CHAT_ID,
        type: "private",
        first_name: "Maria",
      },
      from:
        "from" in overrides
          ? overrides.from
          : {
              id: CHAT_ID,
              is_bot: false,
              first_name: "Maria",
              last_name: "Silva",
              username: "maria_s",
              language_code: "pt-br",
            },
      ...message,
    },
  };
}

function messageOf(raw: unknown): InboundMessage {
  const result = parseTelegramInboundUpdate(raw);
  if (result.kind !== "message") {
    throw new Error(`esperava mensagem, veio ${JSON.stringify(result)}`);
  }
  return result.message;
}

const consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    consoleSpies.push(vi.spyOn(console, method));
  }
});
afterEach(() => {
  // Nada sai para o console: nem chatId, nem nome, nem texto.
  for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  consoleSpies.splice(0).forEach((spy) => spy.mockRestore());
});

describe("mensagem privada de texto", () => {
  it("vira InboundMessage com message_id, chat.id e date preservados", () => {
    const result = parseTelegramInboundUpdate(
      privateUpdate({ text: "Olá, quero um orçamento" }),
    );
    expect(result).toEqual({
      kind: "message",
      updateId: 5001,
      message: {
        externalId: "42",
        conversationExternalId: String(CHAT_ID),
        contactExternalId: String(CHAT_ID),
        sentAt: new Date(DATE * 1000),
        type: "text",
        text: "Olá, quero um orçamento",
        contactDisplay: { name: "Maria Silva", handle: "maria_s" },
      },
    });
  });

  it("/start (com ou sem argumento) é texto normal de cliente — sem vínculo nem resposta", () => {
    expect(messageOf(privateUpdate({ text: "/start" }))).toMatchObject({
      type: "text",
      text: "/start",
    });
    // Mesmo com cara de código de vínculo: este é o bot de atendimento.
    expect(messageOf(privateUpdate({ text: "/start 123456" }))).toMatchObject({
      type: "text",
      text: "/start 123456",
    });
    expect(messageOf(privateUpdate({ text: "/vincular 123456" })).text).toBe(
      "/vincular 123456",
    );
  });

  it("nome e @usuário são só exibição: trocá-los não muda nenhuma identidade", () => {
    const a = messageOf(privateUpdate({ text: "oi" }));
    const b = messageOf(
      privateUpdate(
        { text: "oi" },
        {
          from: {
            id: CHAT_ID,
            is_bot: false,
            first_name: "Outro Nome",
            username: "outro_user",
          },
        },
      ),
    );
    expect(b.contactExternalId).toBe(a.contactExternalId);
    expect(b.conversationExternalId).toBe(a.conversationExternalId);
    expect(b.contactDisplay).toEqual({
      name: "Outro Nome",
      handle: "outro_user",
    });
  });

  it("@usuário fora do formato do Telegram é descartado; nome fica", () => {
    const m = messageOf(
      privateUpdate(
        { text: "oi" },
        {
          from: {
            id: CHAT_ID,
            is_bot: false,
            first_name: "Ana",
            username: "ana com espaço",
          },
        },
      ),
    );
    expect(m.contactDisplay).toEqual({ name: "Ana" });
  });
});

describe("o que é ignorado com segurança", () => {
  it("grupo e supergrupo", () => {
    for (const type of ["group", "supergroup"]) {
      expect(
        parseTelegramInboundUpdate(
          privateUpdate(
            { text: "oi grupo" },
            { chat: { id: -100123, type, title: "Grupo" } },
          ),
        ),
      ).toEqual({ kind: "ignored", updateId: 5001, reason: "not_private" });
    }
  });

  it("canal: post de canal e mensagem com chat do tipo canal", () => {
    for (const key of ["channel_post", "edited_channel_post"]) {
      expect(
        parseTelegramInboundUpdate({
          update_id: 7,
          [key]: {
            message_id: 1,
            date: DATE,
            chat: { id: -100999, type: "channel" },
            text: "anúncio",
          },
        }),
      ).toEqual({ kind: "ignored", updateId: 7, reason: "channel_post" });
    }
    expect(
      parseTelegramInboundUpdate(
        privateUpdate(
          { text: "x" },
          { chat: { id: -100999, type: "channel" } },
        ),
      ),
    ).toMatchObject({ kind: "ignored", reason: "not_private" });
  });

  it("remetente bot", () => {
    expect(
      parseTelegramInboundUpdate(
        privateUpdate(
          { text: "sou um bot" },
          {
            from: { id: CHAT_ID, is_bot: true, first_name: "Bot" },
          },
        ),
      ),
    ).toMatchObject({ kind: "ignored", reason: "bot_sender" });
  });

  it("from.id diferente de chat.id, ou sem remetente", () => {
    expect(
      parseTelegramInboundUpdate(
        privateUpdate(
          { text: "oi" },
          { from: { id: CHAT_ID + 1, is_bot: false, first_name: "X" } },
        ),
      ),
    ).toMatchObject({ kind: "ignored", reason: "sender_mismatch" });
    expect(
      parseTelegramInboundUpdate(
        privateUpdate({ text: "oi" }, { from: undefined }),
      ),
    ).toMatchObject({ kind: "ignored", reason: "sender_mismatch" });
  });

  it("edited_message", () => {
    const { message } = privateUpdate({ text: "editado" });
    expect(
      parseTelegramInboundUpdate({
        update_id: 8,
        edited_message: { ...message, edit_date: DATE + 60 },
      }),
    ).toEqual({ kind: "ignored", updateId: 8, reason: "edited_message" });
  });

  it("updates desconhecidos", () => {
    for (const extra of [
      { callback_query: { id: "1", data: "x" } },
      { my_chat_member: { chat: { id: CHAT_ID, type: "private" } } },
      { business_message: { message_id: 1 } },
      { nome_inventado_no_futuro: {} },
      {},
    ]) {
      expect(parseTelegramInboundUpdate({ update_id: 9, ...extra })).toEqual({
        kind: "ignored",
        updateId: 9,
        reason: "unsupported_update",
      });
    }
  });
});

describe("texto vazio e limites", () => {
  it("texto vazio está fora do contrato do Telegram (1 a 4096): inválido", () => {
    expect(parseTelegramInboundUpdate(privateUpdate({ text: "" }))).toEqual({
      kind: "invalid",
      stage: "content",
    });
  });

  it("só espaço, ou só caracteres de controle: ignorado como vazio", () => {
    for (const text of ["   \n\t  ", "\u0000\u0007\u001b"]) {
      expect(parseTelegramInboundUpdate(privateUpdate({ text }))).toMatchObject(
        { kind: "ignored", reason: "empty_message" },
      );
    }
  });

  it("mensagem sem nenhum conteúdo reconhecido: ignorada como vazia", () => {
    expect(
      parseTelegramInboundUpdate(privateUpdate({ write_access_allowed: {} })),
    ).toMatchObject({ kind: "ignored", reason: "empty_message" });
  });

  it("texto: 4096 passa, 4097 é inválido (unidades UTF-16, como o Telegram conta)", () => {
    expect(
      messageOf(privateUpdate({ text: "a".repeat(4096) })).text,
    ).toHaveLength(4096);
    expect(
      parseTelegramInboundUpdate(privateUpdate({ text: "a".repeat(4097) })),
    ).toEqual({ kind: "invalid", stage: "content" });
    // Emoji conta 2: 2048 cabem, 2048 + 1 letra não.
    expect(messageOf(privateUpdate({ text: "😀".repeat(2048) })).text).toBe(
      "😀".repeat(2048),
    );
    expect(
      parseTelegramInboundUpdate(
        privateUpdate({ text: `${"😀".repeat(2048)}a` }),
      ),
    ).toMatchObject({ kind: "invalid" });
  });

  it("legenda: até 4096 (conta Premium manda maior que 1024), acima disso inválida", () => {
    const photo = [{ file_id: "AgAC1", width: 90, height: 90 }];
    expect(
      messageOf(privateUpdate({ photo, caption: "c".repeat(4096) })).text,
    ).toHaveLength(4096);
    expect(
      parseTelegramInboundUpdate(
        privateUpdate({ photo, caption: "c".repeat(4097) }),
      ),
    ).toEqual({ kind: "invalid", stage: "content" });
  });
});

describe("Unicode e caracteres perigosos", () => {
  it("acentos, emoji compostos, CJK e RTL saem intactos", () => {
    const text = "Olá, ação ☕ 😀 👨‍👩‍👧 中文 مرحبا";
    expect(messageOf(privateUpdate({ text })).text).toBe(text);
  });

  it("NUL e demais controles saem; CRLF vira LF; \\t e \\n ficam", () => {
    expect(
      messageOf(privateUpdate({ text: "a\u0000b\u0007c\r\nd\re\tf\ng" })).text,
    ).toBe("abc\nd\ne\tf\ng");
  });

  it("surrogate solto vira U+FFFD (nada que o Postgres recuse)", () => {
    expect(messageOf(privateUpdate({ text: "x\ud800y" })).text).toBe("x�y");
  });

  it("nome: sem bidi/controle, uma linha, até 128 pontos de código sem partir emoji", () => {
    const m = messageOf(
      privateUpdate(
        { text: "oi" },
        {
          from: {
            id: CHAT_ID,
            is_bot: false,
            first_name: "‮gnp.exe‬  Ana\n\u0000",
            last_name: "😀".repeat(200),
          },
        },
      ),
    );
    const name = m.contactDisplay.name ?? "";
    expect(name.startsWith("gnp.exe Ana 😀")).toBe(true);
    expect(name).not.toMatch(/[‪-‮\u0000\n]/);
    expect(Array.from(name)).toHaveLength(128);
    expect(name.toWellFormed()).toBe(name);
  });
});

describe("formatação e links escondidos", () => {
  it("entities/text_link são descartadas: texto puro, nenhuma URL escondida, nenhum HTML", () => {
    const raw = privateUpdate({
      text: "clique aqui",
      entities: [
        {
          type: "text_link",
          offset: 0,
          length: 11,
          url: "https://evil.example/phish",
        },
      ],
      parse_mode: "HTML",
    });
    const m = messageOf(raw);
    expect(m.text).toBe("clique aqui");
    expect(JSON.stringify(m)).not.toContain("evil.example");
    expect(JSON.stringify(m)).not.toMatch(/entities|parse_mode|text_link/);
  });

  it("marcação no texto é guardada literal — nada é interpretado nem gerado", () => {
    const text = "<b>oi</b><script>alert(1)</script> *negrito* [x](https://y)";
    expect(messageOf(privateUpdate({ text })).text).toBe(text);
  });
});

describe("mídia: só metadados seguros, sem download", () => {
  it("foto: o maior tamanho, legenda como texto, nada além dos metadados", () => {
    const m = messageOf(
      privateUpdate({
        photo: [
          {
            file_id: "AgAC-small",
            file_unique_id: "u1",
            width: 90,
            height: 60,
          },
          {
            file_id: "AgAC-big",
            file_unique_id: "u3",
            width: 1280,
            height: 853,
            file_size: 123456,
          },
          {
            file_id: "AgAC-mid",
            file_unique_id: "u2",
            width: 320,
            height: 213,
          },
        ],
        caption: "fachada da loja",
        caption_entities: [{ type: "bold", offset: 0, length: 7 }],
      }),
    );
    expect(m).toMatchObject({ type: "image", text: "fachada da loja" });
    expect(m.media).toEqual({
      fileRef: "AgAC-big",
      fileSize: 123456,
      width: 1280,
      height: 853,
    });
  });

  it("documento: MIME validado, nome reduzido ao nome-base, campos estranhos descartados", () => {
    const m = messageOf(
      privateUpdate({
        document: {
          file_id: "BQACAgEAAx",
          file_unique_id: "AgADx",
          file_name: "../../etc/‮passwd",
          mime_type: "Application/PDF",
          file_size: 2048,
          file_path: "documents/file_1.pdf",
          url: "https://api.telegram.org/file/bot123:SECRET/documents/file_1.pdf",
          thumbnail: { file_id: "thumb", width: 90, height: 90 },
        },
      }),
    );
    expect(m).toMatchObject({ type: "document", text: "" });
    expect(m.media).toEqual({
      fileRef: "BQACAgEAAx",
      mimeType: "application/pdf",
      fileName: "passwd",
      fileSize: 2048,
    });
    const json = JSON.stringify(m);
    for (const leak of ["api.telegram.org", "file_path", "SECRET", "thumb"]) {
      expect(json).not.toContain(leak);
    }
  });

  it("MIME fora do formato type/subtype é descartado, não repassado", () => {
    const m = messageOf(
      privateUpdate({
        document: {
          file_id: "BQx",
          mime_type: "text/html; charset=utf-8<script>",
        },
      }),
    );
    expect(m.media).toEqual({ fileRef: "BQx" });
  });

  it("voz e áudio viram audio; vídeo, GIF e vídeo redondo viram video; figurinha, sticker", () => {
    expect(
      messageOf(
        privateUpdate({
          voice: { file_id: "AwAC1", duration: 7, mime_type: "audio/ogg" },
        }),
      ),
    ).toMatchObject({
      type: "audio",
      media: { fileRef: "AwAC1", durationSeconds: 7, mimeType: "audio/ogg" },
    });
    expect(
      messageOf(
        privateUpdate({
          audio: {
            file_id: "CQAC1",
            duration: 180,
            mime_type: "audio/mpeg",
            file_name: "musica.mp3",
            performer: "x",
          },
        }),
      ).media,
    ).toEqual({
      fileRef: "CQAC1",
      durationSeconds: 180,
      mimeType: "audio/mpeg",
      fileName: "musica.mp3",
    });
    // GIF: o Telegram preenche animation E document — vale animation.
    expect(
      messageOf(
        privateUpdate({
          animation: {
            file_id: "CgAC1",
            width: 320,
            height: 240,
            duration: 3,
            mime_type: "video/mp4",
          },
          document: { file_id: "CgAC1", mime_type: "video/mp4" },
        }),
      ),
    ).toMatchObject({ type: "video", media: { fileRef: "CgAC1", width: 320 } });
    expect(
      messageOf(
        privateUpdate({
          video_note: { file_id: "DQAC1", length: 240, duration: 9 },
        }),
      ).media,
    ).toEqual({
      fileRef: "DQAC1",
      durationSeconds: 9,
      width: 240,
      height: 240,
    });
    expect(
      messageOf(
        privateUpdate({
          sticker: {
            file_id: "CAAC1",
            width: 512,
            height: 512,
            is_animated: false,
            is_video: false,
            type: "regular",
            emoji: "😀",
          },
        }),
      ),
    ).toMatchObject({ type: "sticker", text: "" });
  });

  it("localização/contato: entram como `other`, sem coordenada nem telefone", () => {
    const loc = messageOf(
      privateUpdate({ location: { latitude: -23.5617, longitude: -46.6559 } }),
    );
    expect(loc).toMatchObject({ type: "other", text: "" });
    expect(loc.media).toBeUndefined();
    expect(JSON.stringify(loc)).not.toContain("23.5617");
    const contact = messageOf(
      privateUpdate({
        contact: { phone_number: "+5511999998888", first_name: "Zé" },
      }),
    );
    expect(contact.type).toBe("other");
    expect(JSON.stringify(contact)).not.toContain("999998888");
  });

  it("file_id fora do formato do Telegram: inválido", () => {
    for (const file_id of ["", "abc/def", "abc def", "x".repeat(257)]) {
      expect(
        parseTelegramInboundUpdate(privateUpdate({ document: { file_id } })),
      ).toEqual({ kind: "invalid", stage: "content" });
    }
  });
});

describe("replay", () => {
  it("o mesmo update produz exatamente o mesmo InboundMessage, sem alterar a entrada", () => {
    const raw = privateUpdate({
      photo: [{ file_id: "AgAC-1", width: 800, height: 600, file_size: 9 }],
      caption: "  repetido 😀 ",
    });
    const before = structuredClone(raw);
    const first = parseTelegramInboundUpdate(raw);
    const second = parseTelegramInboundUpdate(structuredClone(raw));
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(raw).toEqual(before);
  });
});

describe("payload malformado", () => {
  it("envelope fora do contrato: inválido no update", () => {
    for (const raw of [
      null,
      undefined,
      "texto",
      42,
      [],
      {},
      { update_id: "1" },
      { update_id: -1 },
      { update_id: 1.5 },
    ]) {
      expect(parseTelegramInboundUpdate(raw)).toEqual({
        kind: "invalid",
        stage: "update",
      });
    }
  });

  it("cabeçalho da mensagem fora do contrato: inválido na mensagem", () => {
    const base = privateUpdate({ text: "oi" });
    const { message } = base;
    const broken: unknown[] = [
      "texto",
      null,
      { ...message, chat: undefined },
      { ...message, chat: { id: "123", type: "private" } },
      { ...message, message_id: undefined },
      { ...message, message_id: 0 },
      { ...message, date: undefined },
      { ...message, date: 0 },
      { ...message, from: { id: CHAT_ID, first_name: "X" } },
      { ...message, from: { id: 2 ** 60, is_bot: false, first_name: "X" } },
    ];
    for (const m of broken) {
      expect(
        parseTelegramInboundUpdate({ update_id: base.update_id, message: m }),
      ).toEqual({ kind: "invalid", stage: "message" });
    }
  });

  it("conteúdo fora do contrato: inválido no conteúdo", () => {
    for (const content of [
      { text: 123 },
      { photo: [] },
      { photo: [{ file_id: "AgAC", width: -1, height: 1 }] },
      { voice: { file_id: "AwAC" } },
      { document: { file_id: "BQ", file_size: "grande" } },
    ]) {
      expect(parseTelegramInboundUpdate(privateUpdate(content))).toEqual({
        kind: "invalid",
        stage: "content",
      });
    }
  });
});
