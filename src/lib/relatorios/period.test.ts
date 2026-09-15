import { describe, expect, it } from "vitest";
import {
  bucketKeyOf,
  fillBuckets,
  normalizeRange,
  periodDayCount,
  periodLabel,
  pickGranularity,
  reportBuckets,
  reportPeriodBounds,
} from "./period";
import { reportEmailBodySchema, reportFiltersQuerySchema } from "./validation";

describe("período dos relatórios", () => {
  it("limites no fuso de São Paulo, fim exclusivo", () => {
    const b = reportPeriodBounds("2026-09-01", "2026-09-30");
    expect(b.gte.toISOString()).toBe("2026-09-01T03:00:00.000Z");
    expect(b.lt.toISOString()).toBe("2026-10-01T03:00:00.000Z");
  });

  it("Hoje = um dia só (início e fim no mesmo dia local)", () => {
    const b = reportPeriodBounds("2026-09-15", "2026-09-15");
    expect(b.lt.getTime() - b.gte.getTime()).toBe(24 * 60 * 60 * 1000);
    expect(periodLabel("2026-09-15", "2026-09-15")).toBe("15/09/2026");
  });

  it("datas invertidas viram o intervalo certo", () => {
    expect(normalizeRange("2026-09-30", "2026-09-01")).toEqual({
      from: "2026-09-01",
      to: "2026-09-30",
    });
    expect(periodDayCount("2026-09-30", "2026-09-01")).toBe(30);
  });

  it("granularidade: semana/mês por dia, trimestre por semana, ano por mês", () => {
    expect(pickGranularity("2026-09-14", "2026-09-20")).toBe("day");
    expect(pickGranularity("2026-09-01", "2026-09-30")).toBe("day");
    expect(pickGranularity("2026-07-01", "2026-09-30")).toBe("week");
    expect(pickGranularity("2026-01-01", "2026-12-31")).toBe("month");
  });

  it("Ano vira Jan..Dez — 12 baldes", () => {
    const buckets = reportBuckets("2026-01-01", "2026-12-31", "month");
    expect(buckets.map((b) => b.label)).toEqual([
      "Jan",
      "Fev",
      "Mar",
      "Abr",
      "Mai",
      "Jun",
      "Jul",
      "Ago",
      "Set",
      "Out",
      "Nov",
      "Dez",
    ]);
    expect(buckets[0].key).toBe("2026-01-01");
    expect(buckets[11].key).toBe("2026-12-01");
  });

  it("período que cruza o ano identifica o ano no rótulo", () => {
    const labels = reportBuckets("2025-11-10", "2026-02-10", "month").map(
      (b) => b.label,
    );
    expect(labels).toEqual(["Nov/25", "Dez/25", "Jan/26", "Fev/26"]);
  });

  it("semana começa na segunda (mesma régua do date_trunc)", () => {
    // 2026-09-17 é quinta-feira; 2026-09-14 é a segunda.
    expect(bucketKeyOf("2026-09-17", "week")).toBe("2026-09-14");
    expect(bucketKeyOf("2026-09-14", "week")).toBe("2026-09-14");
    expect(bucketKeyOf("2026-09-20", "week")).toBe("2026-09-14");
    const weeks = reportBuckets("2026-09-17", "2026-10-01", "week");
    expect(weeks.map((w) => w.key)).toEqual([
      "2026-09-14",
      "2026-09-21",
      "2026-09-28",
    ]);
  });

  it("dias do mês: um balde por dia", () => {
    expect(reportBuckets("2026-02-01", "2026-02-28", "day")).toHaveLength(28);
  });

  it("fillBuckets completa vazios com zero e soma repetidos", () => {
    const buckets = reportBuckets("2026-09-14", "2026-09-16", "day");
    const series = fillBuckets(
      buckets,
      [
        { bucket: "2026-09-15", created: 2, concluded: 1 },
        { bucket: "2026-09-15", created: 1, concluded: 0 },
        { bucket: "2030-01-01", created: 99, concluded: 99 },
      ],
      { created: 0, concluded: 0 },
    );
    expect(series).toEqual([
      { key: "2026-09-14", label: "14/09", created: 0, concluded: 0 },
      { key: "2026-09-15", label: "15/09", created: 3, concluded: 1 },
      { key: "2026-09-16", label: "16/09", created: 0, concluded: 0 },
    ]);
  });
});

describe("validação dos filtros", () => {
  it("aceita um ano (bissexto inclusive) e recusa mais", () => {
    expect(
      reportFiltersQuerySchema.safeParse({
        from: "2028-01-01",
        to: "2028-12-31",
      }).success,
    ).toBe(true);
    const longo = reportFiltersQuerySchema.safeParse({
      from: "2025-01-01",
      to: "2026-06-30",
    });
    expect(longo.success).toBe(false);
  });

  it("e-mail: destinatários válidos, sem quebra de linha, no máximo 10, sem campo extra", () => {
    const base = {
      tipo: "tickets",
      from: "2026-09-01",
      to: "2026-09-30",
      recipients: ["Ana@Example.com"],
    };
    const ok = reportEmailBodySchema.safeParse(base);
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.recipients).toEqual(["ana@example.com"]);
      expect(ok.data.attachPdf).toBe(true);
    }
    expect(
      reportEmailBodySchema.safeParse({ ...base, recipients: [] }).success,
    ).toBe(false);
    expect(
      reportEmailBodySchema.safeParse({
        ...base,
        recipients: ["a@b.com\r\nBcc: x@y.com"],
      }).success,
    ).toBe(false);
    expect(
      reportEmailBodySchema.safeParse({
        ...base,
        recipients: Array.from({ length: 11 }, (_, i) => `p${i}@example.com`),
      }).success,
    ).toBe(false);
    expect(
      reportEmailBodySchema.safeParse({ ...base, tenantId: "outro" }).success,
    ).toBe(false);
    expect(
      reportEmailBodySchema.safeParse({ ...base, tipo: "financeiro" }).success,
    ).toBe(false);
  });
});
