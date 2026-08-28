import { describe, it, expect } from "vitest";
import {
  fmtClock,
  fmtDuration,
  fmtMinutes,
  computeAdherencePercent,
} from "./time";

describe("fmtClock", () => {
  it("formata HH:MM:SS com zero à esquerda", () => {
    expect(fmtClock(3661)).toBe("01:01:01");
  });

  it("nunca fica negativo mesmo com entrada negativa", () => {
    expect(fmtClock(-10)).toBe("00:00:00");
  });
});

describe("fmtDuration", () => {
  it("0 segundos → '0min'", () => {
    expect(fmtDuration(0)).toBe("0min");
  });

  it("só segundos (sem hora/minuto) → 'Ns'", () => {
    expect(fmtDuration(45)).toBe("45s");
  });

  it("horas e minutos, sem segundos residuais", () => {
    expect(fmtDuration(2 * 3600 + 15 * 60)).toBe("2h 15min");
  });
});

describe("fmtMinutes", () => {
  it("converte minutos para a mesma formatação de fmtDuration", () => {
    expect(fmtMinutes(90)).toBe("1h 30min");
  });
});

describe("computeAdherencePercent", () => {
  it("executado igual ao estimado → 100%", () => {
    expect(computeAdherencePercent(3600, 3600)).toBe(100);
  });

  it("sem estimativas (0) → null, nunca divide por zero", () => {
    expect(computeAdherencePercent(0, 500)).toBeNull();
  });

  it("executado acima do estimado → percentual > 100, arredondado", () => {
    expect(computeAdherencePercent(1000, 1250)).toBe(125);
  });
});
