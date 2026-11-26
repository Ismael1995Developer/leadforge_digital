import { describe, expect, it } from "vitest";
import { parseLegisproCapacity } from "./capacity";

const sample = {
  online: 37,
  configuredCeiling: 100,
  validatedCeiling: null,
  occupancy: 0.37,
  available: 0.63,
  level: "normal",
  memory: { usedMb: 1120, limitMb: 2048, ratio: 0.55 },
  cpu: { ratio: 0.42 },
  database: { active: 24, max: 100, ratio: 0.24 },
  pool: { active: 8, max: 20, ratio: 0.4 },
  redis: null,
  traffic: null,
  eventLoopMs: 8,
  jobs: { pending: 0, running: 0, failed: 0 },
  history: { peak24h: 58, hours: [], days7: [], days30: [] },
  checkedAt: "2026-11-26T00:00:00.000Z",
};

describe("parser da capacidade do LegisPro", () => {
  it("aceita o pacote conhecido e não trata a meta como teste", () => {
    const parsed = parseLegisproCapacity(sample);
    expect(parsed?.online).toBe(37);
    expect(parsed?.validatedCeiling).toBeNull();
  });

  it("aceita banco, pool e histórico sem leitura", () => {
    expect(
      parseLegisproCapacity({
        ...sample,
        database: null,
        pool: null,
        history: null,
        cpu: null,
        jobs: null,
      })?.database,
    ).toBeNull();
  });

  it("recusa campo desconhecido", () => {
    expect(parseLegisproCapacity({ ...sample, email: "a@b.co" })).toBeNull();
  });

  it("recusa nível fora da lista", () => {
    expect(parseLegisproCapacity({ ...sample, level: "limite" })).toBeNull();
  });

  it("aceita o nível crítico", () => {
    expect(parseLegisproCapacity({ ...sample, level: "critico" })?.level).toBe(
      "critico",
    );
  });
});
