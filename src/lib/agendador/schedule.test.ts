import { describe, expect, it } from "vitest";
import { assertValidSchedule, lastOccurrence } from "./schedule";

// America/Sao_Paulo = UTC-3 (sem horário de verão desde 2019).
const at = (iso: string) => new Date(iso);
const occ = (s: Parameters<typeof lastOccurrence>[0], now: string) =>
  lastOccurrence(s, at(now)).toISOString();

describe("lastOccurrence — a cada N minutos", () => {
  it("piso no múltiplo de N", () => {
    expect(occ({ every: 5 }, "2026-10-02T13:07:30.000Z")).toBe(
      "2026-10-02T13:05:00.000Z",
    );
    expect(occ({ every: 5 }, "2026-10-02T13:05:00.000Z")).toBe(
      "2026-10-02T13:05:00.000Z",
    );
  });

  it("a cada 60 cai na hora cheia local", () => {
    expect(occ({ every: 60 }, "2026-10-02T13:59:59.000Z")).toBe(
      "2026-10-02T13:00:00.000Z", // 10:00 em Brasília
    );
  });
});

describe("lastOccurrence — diária", () => {
  it("depois do horário: hoje", () => {
    // 09:00 em Brasília; rotina das 08:00 (11:00Z).
    expect(occ({ daily: "08:00" }, "2026-10-02T12:00:00.000Z")).toBe(
      "2026-10-02T11:00:00.000Z",
    );
  });

  it("antes do horário: ontem", () => {
    // 07:00 em Brasília.
    expect(occ({ daily: "08:00" }, "2026-10-02T10:00:00.000Z")).toBe(
      "2026-10-01T11:00:00.000Z",
    );
  });

  it("usa a data LOCAL, não a UTC", () => {
    // 2026-10-02T01:30Z ainda é 01/10 22:30 em Brasília: a das 02:00 de
    // hoje (local) é 01/10 02:00 = 05:00Z.
    expect(occ({ daily: "02:00" }, "2026-10-02T01:30:00.000Z")).toBe(
      "2026-10-01T05:00:00.000Z",
    );
  });
});

describe("lastOccurrence — mensal", () => {
  const dia1 = { monthly: { day: 1, at: "06:00" } } as const;

  it("depois do dia 1 às 06:00: a deste mês", () => {
    expect(occ(dia1, "2026-10-02T13:00:00.000Z")).toBe(
      "2026-10-01T09:00:00.000Z",
    );
  });

  it("no dia 1 antes das 06:00: a do mês anterior", () => {
    expect(occ(dia1, "2026-10-01T08:00:00.000Z")).toBe(
      "2026-09-01T09:00:00.000Z",
    );
  });

  it("vira o ano", () => {
    expect(occ(dia1, "2027-01-01T05:00:00.000Z")).toBe(
      "2026-12-01T09:00:00.000Z",
    );
  });

  it("dia 1 em UTC mas ainda dia 30 em Brasília: mês anterior", () => {
    expect(occ(dia1, "2026-10-01T02:00:00.000Z")).toBe(
      "2026-09-01T09:00:00.000Z",
    );
  });
});

describe("assertValidSchedule", () => {
  it("recusa horário que nunca alinharia ou não existe", () => {
    expect(() => assertValidSchedule({ every: 7 })).toThrow();
    expect(() => assertValidSchedule({ every: 0 })).toThrow();
    expect(() => assertValidSchedule({ daily: "25:00" })).toThrow();
    expect(() => assertValidSchedule({ daily: "8:00" })).toThrow();
    expect(() =>
      assertValidSchedule({ monthly: { day: 31, at: "06:00" } }),
    ).toThrow();
  });

  it("aceita os formatos válidos", () => {
    expect(() => assertValidSchedule({ every: 30 })).not.toThrow();
    expect(() => assertValidSchedule({ every: 120 })).not.toThrow();
    expect(() => assertValidSchedule({ daily: "23:59" })).not.toThrow();
    expect(() =>
      assertValidSchedule({ monthly: { day: 28, at: "00:00" } }),
    ).not.toThrow();
  });
});
