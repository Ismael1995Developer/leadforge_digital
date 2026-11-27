import { describe, expect, it } from "vitest";
import { isCapacityV2, parseLegisproCapacity } from "./capacity";

const sampleV1 = {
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

const sampleV2 = {
  ...sampleV1,
  contractVersion: 2 as const,
  levelReasons: [] as Array<{
    metric: string;
    level: "atencao" | "critico";
    detail: string;
  }>,
  pool: null,
  postgres: { open: 10, max: 100, ratio: 0.1 },
  application: {
    open: 10,
    active: 0,
    idle: 10,
    idleInTransaction: 0,
    waitingLocks: 0,
    longestIdleInTransactionSeconds: null,
    longestLockWaitSeconds: null,
    longestTransactionSeconds: null,
  },
  prismaPool: {
    limit: 10,
    occupancy: null,
    status: "indisponivel" as const,
  },
  trafficStatus: "sem_amostras" as const,
  collection: { database: "ok" as const, jobs: "ok" as const },
};

describe("parser da capacidade do LegisPro", () => {
  it("aceita o pacote conhecido e não trata a meta como teste", () => {
    const parsed = parseLegisproCapacity(sampleV1);
    expect(parsed?.online).toBe(37);
    expect(parsed?.validatedCeiling).toBeNull();
    expect(parsed && isCapacityV2(parsed)).toBe(false);
  });

  it("aceita banco, pool e histórico sem leitura", () => {
    expect(
      parseLegisproCapacity({
        ...sampleV1,
        database: null,
        pool: null,
        history: null,
        cpu: null,
        jobs: null,
      })?.database,
    ).toBeNull();
  });

  it("recusa campo desconhecido", () => {
    expect(parseLegisproCapacity({ ...sampleV1, email: "a@b.co" })).toBeNull();
  });

  it("recusa nível fora da lista", () => {
    expect(parseLegisproCapacity({ ...sampleV1, level: "limite" })).toBeNull();
  });

  it("aceita o nível crítico", () => {
    expect(
      parseLegisproCapacity({ ...sampleV1, level: "critico" })?.level,
    ).toBe("critico");
  });

  // Hotfix telemetria: o LeadForge precisa aceitar v1 e v2 antes do LegisPro.
  it("aceita o contrato v2 com pool indisponível e 10 conexões ociosas", () => {
    const parsed = parseLegisproCapacity(sampleV2);
    expect(parsed).not.toBeNull();
    expect(parsed && isCapacityV2(parsed)).toBe(true);
    if (!parsed || !isCapacityV2(parsed)) return;
    expect(parsed.prismaPool).toEqual({
      limit: 10,
      occupancy: null,
      status: "indisponivel",
    });
    expect(parsed.application?.idle).toBe(10);
    expect(parsed.application?.active).toBe(0);
    expect(parsed.pool).toBeNull();
    expect(parsed.trafficStatus).toBe("sem_amostras");
  });

  it("aceita v2 com causa de alerta e coleta falha sem inventar zeros", () => {
    const parsed = parseLegisproCapacity({
      ...sampleV2,
      level: "critico",
      levelReasons: [
        {
          metric: "postgres",
          level: "critico",
          detail: "96 de 100 conexões do servidor abertas",
        },
      ],
      postgres: null,
      application: null,
      collection: { database: "falhou", jobs: "falhou" },
    });
    expect(parsed && isCapacityV2(parsed)).toBe(true);
    if (!parsed || !isCapacityV2(parsed)) return;
    expect(parsed.postgres).toBeNull();
    expect(parsed.application).toBeNull();
    expect(parsed.collection.database).toBe("falhou");
    expect(parsed.levelReasons[0]?.metric).toBe("postgres");
  });

  it("recusa v2 com pool gauge antigo (active/max)", () => {
    expect(
      parseLegisproCapacity({
        ...sampleV2,
        pool: { active: 10, max: 10, ratio: 1 },
      }),
    ).toBeNull();
  });
});
