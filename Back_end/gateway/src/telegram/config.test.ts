import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { classifyTelegramError, TgClientError } from "./client-port";
import { loadTelegramConfig, telegramConfigTouched } from "./config";
import { rpcError } from "./test-helpers";

const VALID = {
  TELEGRAM_API_ID: "12345",
  TELEGRAM_API_HASH: "0123456789abcdef0123456789abcdef",
  TG_SESSION_KEY: randomBytes(32).toString("base64"),
  TG_ALLOWED_SESSIONS: "marketing, solar",
};

describe("loadTelegramConfig", () => {
  it("liga com as quatro variáveis válidas", () => {
    const config = loadTelegramConfig(VALID);
    expect(config.enabled).toBe(true);
    expect(config.allowedSessions).toEqual(["marketing", "solar"]);
    expect(config.sessionKey.length).toBe(32);
  });

  it("sem nada: desligado e sem aviso de configuração parcial", () => {
    const config = loadTelegramConfig({});
    expect(config.enabled).toBe(false);
    expect(config.allowedSessions).toEqual([]);
    expect(telegramConfigTouched({})).toBe(false);
  });

  it.each([
    ["TELEGRAM_API_ID", "abc"],
    ["TELEGRAM_API_HASH", "curto"],
    ["TG_SESSION_KEY", randomBytes(16).toString("base64")],
    ["TG_ALLOWED_SESSIONS", "../etc"],
  ])("%s inválida desliga e é apontada pelo nome", (name, value) => {
    const config = loadTelegramConfig({ ...VALID, [name]: value });
    expect(config.enabled).toBe(false);
    expect(config.problems).toEqual([name]);
    expect(JSON.stringify(config.problems)).not.toContain(value);
  });
});

describe("classifyTelegramError", () => {
  it.each([
    ["AUTH_KEY_UNREGISTERED", "AUTH_REVOKED"],
    ["SESSION_REVOKED", "AUTH_REVOKED"],
    ["USER_DEACTIVATED_BAN", "AUTH_REVOKED"],
    ["PASSWORD_HASH_INVALID", "PASSWORD_INVALID"],
    // código real devolvido pelo Telegram a um api_id falso (conferido em 2026-11-03)
    ["API_ID_INVALID", "API_CREDENTIALS_INVALID"],
    ["ALGO_NOVO", "UNKNOWN"],
  ])("%s → %s", (tg, code) => {
    expect(classifyTelegramError(rpcError(tg)).code).toBe(code);
  });

  it("FLOOD_WAIT carrega os segundos", () => {
    const e = classifyTelegramError(rpcError("FLOOD_WAIT_42", 42));
    expect(e.code).toBe("FLOOD_WAIT");
    expect(e.retryAfterSeconds).toBe(42);
  });

  it("erro de rede e TgClientError passam adiante", () => {
    expect(
      classifyTelegramError(Object.assign(new Error("x"), { code: "ECONNRESET" }))
        .code,
    ).toBe("NETWORK");
    const own = new TgClientError("QR_EXPIRED");
    expect(classifyTelegramError(own)).toBe(own);
  });
});
