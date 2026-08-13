import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDashboardRange } from "./dateRange";

// Congela "agora" pra cada preset ser determinístico — sem isto o teste
// dependeria do dia/hora em que roda (ex.: "current_month" perto da virada).
const FAKE_NOW = new Date(2026, 5, 15, 14, 30, 0); // 15/jun/2026, quarta-feira

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FAKE_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("resolveDashboardRange", () => {
  it("today: começa e termina no dia corrente (meia-noite a meia-noite)", () => {
    const range = resolveDashboardRange("today");
    expect(range.start).toEqual(new Date(2026, 5, 15, 0, 0, 0, 0));
    expect(range.end).toEqual(new Date(2026, 5, 16, 0, 0, 0, 0));
  });

  it("7d: inclui hoje + 6 dias anteriores (7 dias no total)", () => {
    const range = resolveDashboardRange("7d");
    expect(range.start).toEqual(new Date(2026, 5, 9, 0, 0, 0, 0));
    expect(range.end).toEqual(new Date(2026, 5, 16, 0, 0, 0, 0));
    const days = (range.end.getTime() - range.start.getTime()) / 86_400_000;
    expect(days).toBe(7);
  });

  it("30d: inclui hoje + 29 dias anteriores (30 dias no total)", () => {
    const range = resolveDashboardRange("30d");
    const days = (range.end.getTime() - range.start.getTime()) / 86_400_000;
    expect(days).toBe(30);
    expect(range.end).toEqual(new Date(2026, 5, 16, 0, 0, 0, 0));
  });

  it("current_month: do dia 1 do mês corrente ao dia 1 do mês seguinte", () => {
    const range = resolveDashboardRange("current_month");
    expect(range.start).toEqual(new Date(2026, 5, 1, 0, 0, 0, 0));
    expect(range.end).toEqual(new Date(2026, 6, 1, 0, 0, 0, 0));
  });

  it("previous_month: mês anterior inteiro, não os últimos 30 dias", () => {
    const range = resolveDashboardRange("previous_month");
    expect(range.start).toEqual(new Date(2026, 4, 1, 0, 0, 0, 0));
    expect(range.end).toEqual(new Date(2026, 5, 1, 0, 0, 0, 0));
  });

  it("janeiro: previous_month cruza a virada de ano corretamente", () => {
    vi.setSystemTime(new Date(2026, 0, 10));
    const range = resolveDashboardRange("previous_month");
    expect(range.start).toEqual(new Date(2025, 11, 1, 0, 0, 0, 0));
    expect(range.end).toEqual(new Date(2026, 0, 1, 0, 0, 0, 0));
  });

  it("custom: usa start/end informados, incluindo o dia final inteiro", () => {
    const range = resolveDashboardRange("custom", {
      start: new Date(2026, 2, 1),
      end: new Date(2026, 2, 5),
    });
    expect(range.start).toEqual(new Date(2026, 2, 1, 0, 0, 0, 0));
    expect(range.end).toEqual(new Date(2026, 2, 6, 0, 0, 0, 0)); // inclusive
  });

  it("custom sem start/end lança erro", () => {
    expect(() => resolveDashboardRange("custom")).toThrow();
  });

  it("previousStart/previousEnd formam uma janela de mesma duração, imediatamente anterior", () => {
    const range = resolveDashboardRange("7d");
    expect(range.previousEnd).toEqual(range.start);
    const currentDuration = range.end.getTime() - range.start.getTime();
    const previousDuration =
      range.previousEnd.getTime() - range.previousStart.getTime();
    expect(previousDuration).toBe(currentDuration);
  });

  it("previousStart/previousEnd de current_month não se sobrepõem ao range atual", () => {
    const range = resolveDashboardRange("current_month");
    expect(range.previousEnd.getTime()).toBeLessThanOrEqual(
      range.start.getTime(),
    );
  });
});
