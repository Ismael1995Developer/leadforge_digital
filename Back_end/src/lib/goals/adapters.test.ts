/**
 * Adaptadores de horas (GOALS.3) sem banco: o realizado em minutos é a fonte
 * TRUNCADA (nunca arredondada para cima) e as duas métricas de horas leem a
 * mesma coleta na mesma execução.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/faturamento-horas/collect", () => ({
  collectTimeItems: vi.fn().mockResolvedValue([]),
  collectFeeItems: vi.fn().mockResolvedValue([]),
}));
vi.mock("@backend/lib/faturamento-horas/reports", () => ({
  aggregateHours: vi.fn(),
}));

import { collectTimeItems } from "@backend/lib/faturamento-horas/collect";
import { aggregateHours } from "@backend/lib/faturamento-horas/reports";
import {
  billableValueAdapter,
  createGoalRun,
  hoursBillableAdapter,
  type AdapterInput,
} from "./adapters";

const input: AdapterInput = {
  tenantId: "t",
  space: "myfamily",
  from: new Date("2030-03-01T03:00:00Z"),
  to: new Date("2030-04-01T03:00:00Z"),
  timeZone: "America/Sao_Paulo",
};

function fonte(billableSeconds: number, billableAmountCents: number) {
  vi.mocked(aggregateHours).mockReturnValue({
    hours: { billableSeconds },
    finance: { billableAmountCents },
  } as unknown as ReturnType<typeof aggregateHours>);
}

beforeEach(() => {
  vi.mocked(collectTimeItems).mockClear();
});

describe("HOURS_BILLABLE", () => {
  it("segundos → minutos por truncamento: 59min59s = 59 minutos, nunca 60", async () => {
    fonte(59 * 60 + 59, 0);
    expect(await hoursBillableAdapter.getRealized(input)).toBe(59);
    fonte(92 * 3600 + 43 * 60 + 30, 0);
    expect(await hoursBillableAdapter.getRealized(input)).toBe(92 * 60 + 43);
  });
});

describe("coleta compartilhada", () => {
  it("as duas métricas de horas na mesma execução e janela: uma coleta só", async () => {
    fonte(3_600, 15_000);
    const run = createGoalRun();
    const [minutes, cents] = await Promise.all([
      hoursBillableAdapter.getRealized(input, run),
      billableValueAdapter.getRealized(input, run),
    ]);
    expect(minutes).toBe(60);
    expect(cents).toBe(15_000);
    expect(collectTimeItems).toHaveBeenCalledTimes(1);
  });

  it("sem execução compartilhada, cada leitura coleta de novo", async () => {
    fonte(3_600, 15_000);
    await hoursBillableAdapter.getRealized(input);
    await billableValueAdapter.getRealized(input);
    expect(collectTimeItems).toHaveBeenCalledTimes(2);
  });

  it("janelas diferentes não se misturam na memória", async () => {
    fonte(60, 1);
    const run = createGoalRun();
    await hoursBillableAdapter.getRealized(input, run);
    await hoursBillableAdapter.getRealized(
      { ...input, to: new Date("2030-03-15T03:00:00Z") },
      run,
    );
    expect(collectTimeItems).toHaveBeenCalledTimes(2);
  });
});
