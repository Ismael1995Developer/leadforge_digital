/**
 * Testes puros de meta semanal (Fase 9.2) — sem runtime/Postgres. Cobre os
 * itens de teste obrigatórios #1–7 e #9 (classificação e virada de semana
 * por fuso). A parte async (`getWeeklyTargetProgress`, integrada com
 * `getJornada`) é coberta em repository.integration.test.ts.
 */
import { describe, it, expect } from "vitest";
import {
  classifyWeeklyProgress,
  computeWeekBoundsInZone,
  lastWorkWeekday,
} from "./weeklyTarget";

const MON_FRI = [1, 2, 3, 4, 5];

describe("classifyWeeklyProgress", () => {
  it("1. 44h (2640min) configuradas corretamente — remaining/percentual batem", () => {
    const result = classifyWeeklyProgress({
      weeklyTargetMinutes: 44 * 60,
      workedWeekMinutes: 1980, // 33h
      workDays: MON_FRI,
      daysSinceMonday: 4, // sexta — semana inteira já "elapsed"
    });

    expect(result.weeklyTargetMinutes).toBe(2640);
    expect(result.remainingMinutes).toBe(660); // 11h
    expect(result.completionPercent).toBe(75);
    expect(result.overtimeAgainstWeeklyTargetMinutes).toBe(0);
  });

  it("2. 50h (3000min) configuradas corretamente", () => {
    const result = classifyWeeklyProgress({
      weeklyTargetMinutes: 50 * 60,
      workedWeekMinutes: 1500, // 25h — metade
      workDays: MON_FRI,
      daysSinceMonday: 4,
    });

    expect(result.weeklyTargetMinutes).toBe(3000);
    expect(result.completionPercent).toBe(50);
    expect(result.remainingMinutes).toBe(1500);
  });

  it("3. meta personalizada (ex.: 37h = 2220min) configurada corretamente", () => {
    const result = classifyWeeklyProgress({
      weeklyTargetMinutes: 2220,
      workedWeekMinutes: 2220,
      workDays: MON_FRI,
      daysSinceMonday: 4,
    });

    expect(result.weeklyTargetMinutes).toBe(2220);
    expect(result.targetStatus).toBe("COMPLETED");
  });

  it("4. sem meta (null) → NO_TARGET, sem inventar remaining/percentual", () => {
    const result = classifyWeeklyProgress({
      weeklyTargetMinutes: null,
      workedWeekMinutes: 500,
      workDays: MON_FRI,
      daysSinceMonday: 2,
    });

    expect(result.targetStatus).toBe("NO_TARGET");
    expect(result.weeklyTargetMinutes).toBeNull();
    expect(result.remainingMinutes).toBeNull();
    expect(result.completionPercent).toBeNull();
    expect(result.overtimeAgainstWeeklyTargetMinutes).toBeNull();
    // workedWeekMinutes é sempre um fato observável, mesmo sem meta.
    expect(result.workedWeekMinutes).toBe(500);
  });

  it("5. progresso semanal — significativamente abaixo do ritmo esperado até agora → BELOW", () => {
    // 40h/semana, Seg-Sex (480min/dia). "Agora" = quarta (3º dia útil): 3 de
    // 5 dias já passaram → esperado até agora = 2400*3/5 = 1440min; 80% disso
    // = 1152min. 1000min fica abaixo.
    const result = classifyWeeklyProgress({
      weeklyTargetMinutes: 2400,
      workedWeekMinutes: 1000,
      workDays: MON_FRI,
      daysSinceMonday: 2, // quarta-feira
    });

    expect(result.targetStatus).toBe("BELOW");
  });

  it("5b. progresso semanal — dentro do ritmo esperado (mesmo cenário, mais horas) → ON_TRACK", () => {
    const result = classifyWeeklyProgress({
      weeklyTargetMinutes: 2400,
      workedWeekMinutes: 1200, // acima dos 1152min (80% do esperado)
      workDays: MON_FRI,
      daysSinceMonday: 2,
    });

    expect(result.targetStatus).toBe("ON_TRACK");
  });

  it("6. meta semanal concluída (executado == meta) → COMPLETED, sem excedente", () => {
    const result = classifyWeeklyProgress({
      weeklyTargetMinutes: 2640,
      workedWeekMinutes: 2640,
      workDays: MON_FRI,
      daysSinceMonday: 4,
    });

    expect(result.targetStatus).toBe("COMPLETED");
    expect(result.remainingMinutes).toBe(0);
    expect(result.overtimeAgainstWeeklyTargetMinutes).toBe(0);
    expect(result.completionPercent).toBe(100);
  });

  it("7. meta semanal excedida → EXCEEDED, excedente calculado, remaining zerado", () => {
    const result = classifyWeeklyProgress({
      weeklyTargetMinutes: 2640,
      workedWeekMinutes: 2740, // +100min
      workDays: MON_FRI,
      daysSinceMonday: 4,
    });

    expect(result.targetStatus).toBe("EXCEEDED");
    expect(result.remainingMinutes).toBe(0);
    expect(result.overtimeAgainstWeeklyTargetMinutes).toBe(100);
    expect(result.completionPercent).toBeGreaterThan(100);
  });

  it("não usa float — todo campo numérico é inteiro mesmo com percentuais não-exatos", () => {
    const result = classifyWeeklyProgress({
      weeklyTargetMinutes: 2640,
      workedWeekMinutes: 1000,
      workDays: MON_FRI,
      daysSinceMonday: 4,
    });

    expect(Number.isInteger(result.completionPercent)).toBe(true);
    expect(Number.isInteger(result.remainingMinutes)).toBe(true);
    expect(Number.isInteger(result.overtimeAgainstWeeklyTargetMinutes)).toBe(
      true,
    );
  });
});

describe("computeWeekBoundsInZone — 9. virada de semana no fuso da pessoa, não em UTC", () => {
  it("23h30 de domingo em America/Sao_Paulo (já é segunda em UTC) continua na semana ANTERIOR", () => {
    // 2026-03-08 é domingo, 2026-03-09 é segunda (calendário real). Este
    // instante já é 2026-03-09T01:30 em UTC (segunda), mas ainda
    // 2026-03-08T22:30 em BRT (domingo) — uma virada de semana ingênua em
    // UTC erraria o dia.
    const now = new Date("2026-03-09T01:30:00.000Z");
    const { weekStart, weekEndExclusive, daysSinceMonday } =
      computeWeekBoundsInZone(now, "America/Sao_Paulo");

    expect(daysSinceMonday).toBe(6); // domingo = último dia da semana Seg-Dom
    // A semana ainda é a que começou na segunda 2026-03-02 (BRT).
    expect(weekStart.toISOString()).toBe("2026-03-02T03:00:00.000Z"); // 00:00 BRT
    expect(weekEndExclusive.toISOString()).toBe("2026-03-09T03:00:00.000Z"); // próxima segunda 00:00 BRT
    expect(now >= weekStart && now < weekEndExclusive).toBe(true);
  });

  it("logo após a meia-noite de segunda em America/Sao_Paulo já vira a semana NOVA", () => {
    // 2026-03-09T04:00:00Z = 2026-03-09T01:00:00-03:00 (01h BRT de segunda).
    const now = new Date("2026-03-09T04:00:00.000Z");
    const { weekStart, daysSinceMonday } = computeWeekBoundsInZone(
      now,
      "America/Sao_Paulo",
    );

    expect(daysSinceMonday).toBe(0); // segunda = 1º dia da semana
    expect(weekStart.toISOString()).toBe("2026-03-09T03:00:00.000Z");
  });
});

describe("lastWorkWeekday", () => {
  it("Seg-Sex → sexta (5) é o último dia de trabalho", () => {
    expect(lastWorkWeekday([1, 2, 3, 4, 5])).toBe(5);
  });

  it("Ter-Sáb (grade não padrão) → sábado (6) é o último dia de trabalho", () => {
    expect(lastWorkWeekday([2, 3, 4, 5, 6])).toBe(6);
  });

  it("sem dia de trabalho → null", () => {
    expect(lastWorkWeekday([])).toBeNull();
  });
});
