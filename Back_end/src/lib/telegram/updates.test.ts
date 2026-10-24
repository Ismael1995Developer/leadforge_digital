import { describe, expect, it } from "vitest";
import {
  isValidWebhookSecret,
  normalizeBotUsername,
  telegramBotLink,
} from "./config";
import {
  LINK_REPLIES,
  TELEGRAM_MAX_TEXT,
  parseLinkCommand,
  telegramUpdateSchema,
} from "./updates";

const BOT = "LeadForgeBot";

describe("parseLinkCommand", () => {
  it("/vincular e /start com código de 6 dígitos", () => {
    expect(parseLinkCommand("/vincular 123456", BOT)).toEqual({
      kind: "link",
      code: "123456",
    });
    // Deep link t.me/<bot>?start=123456 chega assim.
    expect(parseLinkCommand("/start 123456", BOT)).toEqual({
      kind: "link",
      code: "123456",
    });
    expect(parseLinkCommand("  /VINCULAR   654321  ", BOT)).toEqual({
      kind: "link",
      code: "654321",
    });
  });

  it("menção ao NOSSO bot vale; a outro bot, é ignorada", () => {
    expect(parseLinkCommand("/vincular@leadforgebot 123456", BOT)).toEqual({
      kind: "link",
      code: "123456",
    });
    expect(parseLinkCommand("/vincular@OutroBot 123456", BOT)).toBeNull();
  });

  it("sem usuário configurado, aceita a menção", () => {
    expect(parseLinkCommand("/start@QualquerBot 123456", null)).toEqual({
      kind: "link",
      code: "123456",
    });
  });

  it("comando sem código válido vira instrução, sem tentativa", () => {
    for (const text of [
      "/vincular",
      "/start",
      "/vincular abc123",
      "/vincular 12345",
      "/vincular 1234567",
      "/vincular 123456 789012",
    ]) {
      expect(parseLinkCommand(text, BOT)).toEqual({ kind: "help" });
    }
  });

  it("qualquer outro texto não é com o vínculo", () => {
    for (const text of ["olá", "123456", "/ajuda", "/startx 123456", ""]) {
      expect(parseLinkCommand(text, BOT)).toBeNull();
    }
  });
});

describe("telegramUpdateSchema", () => {
  const ok = {
    update_id: 10,
    message: {
      message_id: 1,
      date: 1700000000,
      chat: { id: 42, type: "private", first_name: "Gisele" },
      from: { id: 42, is_bot: false },
      text: "/start 123456",
    },
  };

  it("aceita o update de texto e descarta campos que não usamos", () => {
    const parsed = telegramUpdateSchema.parse(ok);
    expect(parsed.message?.chat).toEqual({ id: 42, type: "private" });
    expect(parsed).not.toHaveProperty("message.from");
  });

  it("update sem mensagem (outro tipo) é válido — e ignorado adiante", () => {
    expect(
      telegramUpdateSchema.safeParse({ update_id: 11, callback_query: {} })
        .success,
    ).toBe(true);
  });

  it("recusa estrutura errada e texto acima do teto", () => {
    expect(telegramUpdateSchema.safeParse({}).success).toBe(false);
    expect(telegramUpdateSchema.safeParse({ update_id: "10" }).success).toBe(
      false,
    );
    expect(
      telegramUpdateSchema.safeParse({
        ...ok,
        message: { ...ok.message, chat: { id: "42", type: "private" } },
      }).success,
    ).toBe(false);
    expect(
      telegramUpdateSchema.safeParse({
        ...ok,
        message: { ...ok.message, text: "x".repeat(TELEGRAM_MAX_TEXT + 1) },
      }).success,
    ).toBe(false);
  });
});

describe("respostas ao usuário", () => {
  it("nenhuma resposta repete código ou chat", () => {
    for (const text of Object.values(LINK_REPLIES)) {
      expect(text).not.toMatch(/\d{6}/);
      expect(text.length).toBeLessThanOrEqual(TELEGRAM_MAX_TEXT);
    }
  });
});

describe("config do bot", () => {
  it("normaliza o usuário do bot pelas regras do Telegram", () => {
    expect(normalizeBotUsername("@LeadForgeBot")).toBe("LeadForgeBot");
    expect(normalizeBotUsername(" leadforge_bot ")).toBe("leadforge_bot");
    expect(normalizeBotUsername("leadforge")).toBeNull(); // não termina em bot
    expect(normalizeBotUsername("abot")).toBeNull(); // curto demais
    expect(normalizeBotUsername("lead-forge-bot")).toBeNull();
    expect(normalizeBotUsername(undefined)).toBeNull();
    expect(normalizeBotUsername("")).toBeNull();
  });

  it("monta o link com e sem o deep link do código", () => {
    expect(telegramBotLink("LeadForgeBot")).toBe("https://t.me/LeadForgeBot");
    expect(telegramBotLink("LeadForgeBot", "123456")).toBe(
      "https://t.me/LeadForgeBot?start=123456",
    );
  });

  it("segredo do webhook no formato do setWebhook", () => {
    expect(isValidWebhookSecret("abc_DEF-123")).toBe(true);
    expect(isValidWebhookSecret("")).toBe(false);
    expect(isValidWebhookSecret("com espaço")).toBe(false);
    expect(isValidWebhookSecret("x".repeat(257))).toBe(false);
  });
});
