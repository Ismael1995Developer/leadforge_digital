import { describe, it, expect } from "vitest";
import { isRetryableHttpError, computeRetryDelaySeconds } from "./retry-policy";

describe("isRetryableHttpError", () => {
  it("timeout é sempre retryable, independente do status", () => {
    expect(isRetryableHttpError({ timedOut: true })).toBe(true);
    expect(isRetryableHttpError({ timedOut: true, httpStatus: 400 })).toBe(
      true,
    );
  });

  it("429 e 5xx de gateway são retryable", () => {
    for (const status of [429, 500, 502, 503, 504]) {
      expect(isRetryableHttpError({ httpStatus: status })).toBe(true);
    }
  });

  it("erros permanentes (400, 401, 403, 404, 422) não são retryable", () => {
    for (const status of [400, 401, 403, 404, 422]) {
      expect(isRetryableHttpError({ httpStatus: status })).toBe(false);
    }
  });

  it("sem status e sem timeout, não é retryable", () => {
    expect(isRetryableHttpError({})).toBe(false);
  });
});

describe("computeRetryDelaySeconds", () => {
  it("cresce exponencialmente a partir de 30s", () => {
    expect(computeRetryDelaySeconds(1)).toBe(30);
    expect(computeRetryDelaySeconds(2)).toBe(60);
    expect(computeRetryDelaySeconds(3)).toBe(120);
    expect(computeRetryDelaySeconds(4)).toBe(240);
  });

  it("nunca ultrapassa o teto de 1h", () => {
    expect(computeRetryDelaySeconds(20)).toBe(3600);
  });

  it("tolera attempts=0 sem erro (trata como primeira tentativa)", () => {
    expect(computeRetryDelaySeconds(0)).toBe(30);
  });
});
