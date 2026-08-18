import { describe, it, expect } from "vitest";
import { startOfDay } from "./dates";

describe("startOfDay", () => {
  it("1. retorna início do dia: hora/minuto/segundo/ms zerados", () => {
    const d = startOfDay(new Date("2026-08-18T15:42:31.500"));
    expect(d.getHours()).toBe(0);
    expect(d.getMinutes()).toBe(0);
    expect(d.getSeconds()).toBe(0);
    expect(d.getMilliseconds()).toBe(0);
  });

  it("2. preserva ano/mês/dia do argumento recebido", () => {
    const d = startOfDay(new Date("2026-08-18T23:59:59.999"));
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(7); // agosto = índice 7
    expect(d.getDate()).toBe(18);
  });

  it("3. sem argumento, usa a data/hora atual (só zera a hora)", () => {
    const now = new Date();
    const d = startOfDay();
    expect(d.getFullYear()).toBe(now.getFullYear());
    expect(d.getMonth()).toBe(now.getMonth());
    expect(d.getDate()).toBe(now.getDate());
    expect(d.getHours()).toBe(0);
  });

  it("4. não muta o argumento original", () => {
    const original = new Date("2026-08-18T15:42:31.500");
    const originalTime = original.getTime();
    const result = startOfDay(original);

    expect(original.getTime()).toBe(originalTime);
    expect(original.getHours()).toBe(15);
    expect(result).not.toBe(original); // objetos diferentes
    expect(result.getTime()).not.toBe(original.getTime());
  });
});
