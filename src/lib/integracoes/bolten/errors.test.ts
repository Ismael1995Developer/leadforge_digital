import { describe, expect, it } from "vitest";
import {
  BOLTEN_MAX_RETRY_AFTER_SECONDS,
  BoltenError,
  boltenRetryDelaySeconds,
  classifyBoltenFailure,
  parseRetryAfterSeconds,
} from "./errors";

const NOW = Date.parse("2026-10-07T12:00:00.000Z");

describe("classifyBoltenFailure — leitura", () => {
  it.each([
    [400, "VALIDATION_ERROR", false],
    [401, "AUTH_ERROR", false],
    [403, "FORBIDDEN", false],
    [404, "NOT_FOUND", false],
    [409, "REMOTE_ERROR", false],
    [422, "VALIDATION_ERROR", false],
    [429, "RATE_LIMIT", true],
    [500, "REMOTE_ERROR", true],
    [502, "REMOTE_ERROR", true],
    [503, "REMOTE_ERROR", true],
    [504, "REMOTE_ERROR", true],
    // Fora da lista de retry-policy.ts: 5xx que repetir não resolve.
    [501, "REMOTE_ERROR", false],
    [302, "REMOTE_ERROR", false],
    [418, "REMOTE_ERROR", false],
  ] as const)("HTTP %s → %s (retryable %s)", (status, code, retryable) => {
    expect(classifyBoltenFailure({ kind: "http", status })).toEqual({
      code,
      retryable,
    });
  });

  it("timeout e erro de rede numa leitura podem ser repetidos", () => {
    expect(classifyBoltenFailure({ kind: "timeout" })).toEqual({
      code: "TIMEOUT",
      retryable: true,
    });
    expect(classifyBoltenFailure({ kind: "network" })).toEqual({
      code: "NETWORK_ERROR",
      retryable: true,
    });
  });
});

describe("classifyBoltenFailure — escrita (regra reservada, sem uso no PR 1)", () => {
  it("5xx, timeout e rede numa escrita são resultado desconhecido, nunca repetição", () => {
    for (const failure of [
      { kind: "http", status: 500 },
      { kind: "timeout" },
      { kind: "network" },
    ] as const) {
      expect(classifyBoltenFailure(failure, "write")).toEqual({
        code: "OUTCOME_UNKNOWN",
        retryable: false,
      });
    }
  });

  it("429 numa escrita continua repetível: a Bolten recusou antes de processar", () => {
    expect(
      classifyBoltenFailure({ kind: "http", status: 429 }, "write"),
    ).toEqual({ code: "RATE_LIMIT", retryable: true });
  });
});

describe("parseRetryAfterSeconds", () => {
  it("lê segundos inteiros", () => {
    expect(parseRetryAfterSeconds("12", NOW)).toBe(12);
    expect(parseRetryAfterSeconds(" 0 ", NOW)).toBe(0);
  });

  it("lê data HTTP no futuro e no passado", () => {
    expect(parseRetryAfterSeconds("Wed, 07 Oct 2026 12:00:45 GMT", NOW)).toBe(
      45,
    );
    expect(parseRetryAfterSeconds("Wed, 07 Oct 2026 11:00:00 GMT", NOW)).toBe(
      0,
    );
  });

  it("ignora valor que não é segundos nem data HTTP", () => {
    for (const value of ["", "abc", "1.5", "-3", "amanhã", null, undefined]) {
      expect(parseRetryAfterSeconds(value, NOW)).toBeNull();
    }
  });

  it("limita a espera ao teto da política", () => {
    expect(parseRetryAfterSeconds("999999", NOW)).toBe(
      BOLTEN_MAX_RETRY_AFTER_SECONDS,
    );
  });
});

describe("boltenRetryDelaySeconds", () => {
  it("o Retry-After manda quando existe", () => {
    expect(boltenRetryDelaySeconds("7", NOW)).toBe(7);
  });

  it("sem Retry-After usa o backoff de retry-policy.ts", () => {
    expect(boltenRetryDelaySeconds(null, NOW)).toBe(30);
    expect(boltenRetryDelaySeconds(null, NOW, 2)).toBe(60);
    expect(boltenRetryDelaySeconds("lixo", NOW, 3)).toBe(120);
  });
});

describe("BoltenError", () => {
  it("usa mensagem fixa por código", () => {
    const error = new BoltenError({ code: "CONFIG_ERROR" });
    expect(error.message).toContain("BOLTEN_API_KEY");
    expect(error.name).toBe("BoltenError");
    expect(error.retryable).toBe(false);
  });

  it("erro não repetível nunca carrega espera", () => {
    const error = new BoltenError({
      code: "NOT_FOUND",
      retryable: false,
      retryAfterSeconds: 30,
    });
    expect(error.retryAfterSeconds).toBeNull();
  });
});
