import { describe, expect, it } from "vitest";
import {
  nextPollDelay,
  parseRetryAfter,
  POLL_FIRST_MS,
  POLL_MAX_MS,
  POLL_STOP_AFTER_MS,
} from "./poll";

describe("ritmo da consulta do pagamento (Bug-030)", () => {
  it("começa em 5 s e cresce 1,5× até o teto de 30 s", () => {
    const delays: number[] = [];
    let previous: number | null = null;
    for (let i = 0; i < 8; i++) {
      previous = nextPollDelay({ previousMs: previous, elapsedMs: 0 })!;
      delays.push(previous);
    }
    expect(delays[0]).toBe(POLL_FIRST_MS);
    expect(delays[1]).toBe(7_500);
    expect(delays.at(-1)).toBe(POLL_MAX_MS);
    expect(Math.max(...delays)).toBe(POLL_MAX_MS);
  });

  it("para depois de 10 minutos", () => {
    expect(
      nextPollDelay({ previousMs: 30_000, elapsedMs: POLL_STOP_AFTER_MS }),
    ).toBeNull();
  });

  it("429 espera o Retry-After quando ele é maior que o intervalo", () => {
    expect(
      nextPollDelay({ previousMs: null, elapsedMs: 0, retryAfterSeconds: 42 }),
    ).toBe(42_000);
    expect(
      nextPollDelay({ previousMs: 20_000, elapsedMs: 0, retryAfterSeconds: 1 }),
    ).toBe(POLL_MAX_MS);
  });

  it("lê só Retry-After numérico", () => {
    expect(parseRetryAfter("12")).toBe(12);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("Wed, 21 Oct 2015 07:28:00 GMT")).toBeNull();
    expect(parseRetryAfter("0")).toBeNull();
  });
});
