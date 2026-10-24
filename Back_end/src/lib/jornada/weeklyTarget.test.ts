/**
 * Testes puros de meta semanal (Fase 9.2) — sem runtime/Postgres. Cobre os
 * itens de teste obrigatórios #1–7 e #9 (classificação e virada de semana
 * por fuso). A parte async (`getWeeklyTargetProgress`, integrada com
 * `getJornada`) é coberta em repository.integration.test.ts.
 *
 * `getWeeklyTargetProgressBatch` também é testada AQUI (não só na
 * integração): ela recebe `db` por parâmetro exatamente pra permitir um
 * dublê — testar o CONTRATO de "1 query por janela de semana, não 1 por
 * pessoa" com um `db` fake é determinístico; espionar o client real do
 * Prisma na integração se mostrou frágil (delegate methods não são
 * propriedades simples espionáveis).
 */
import { describe, it, expect, vi } from "vitest";
import {
  classifyWeeklyProgress,
  computeWeekBoundsInZone,
  lastWorkWeekday,
  getWeeklyTargetProgressBatch,
} from "./weeklyTarget";
import type { WorkScheduleDTO } from "@backend/lib/usuarios/types";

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

function fakeSchedule(
  overrides: Partial<WorkScheduleDTO> = {},
): WorkScheduleDTO {
  return {
    userId: "u",
    space: "marketing",
    timezone: "America/Sao_Paulo",
    workDays: MON_FRI,
    workStart: "08:00",
    workEnd: "18:00",
    breaks: [],
    autoPause: false,
    autoCloseAtEnd: true,
    weeklyTargetMinutes: null,
    ...overrides,
  };
}

type FakeDb = Parameters<typeof getWeeklyTargetProgressBatch>[0];

describe("getWeeklyTargetProgressBatch — perf da Jornada: 1 query por janela de semana, não por pessoa", () => {
  it("N pessoas no MESMO fuso → 1 única chamada a groupBy cobrindo todo mundo, cada uma com o próprio total", async () => {
    const groupBy = vi.fn().mockResolvedValue([
      { performedById: "u1", _sum: { seconds: 3600 } },
      { performedById: "u2", _sum: { seconds: 1800 } },
    ]);
    const fakeDb = { taskTimeEntry: { groupBy } } as unknown as FakeDb;

    const people = ["u1", "u2", "u3"].map((userId) => ({
      userId,
      schedule: fakeSchedule({ userId, weeklyTargetMinutes: 2400 }),
    }));

    const result = await getWeeklyTargetProgressBatch(fakeDb, {
      tenantId: "leadforge",
      space: "marketing",
      people,
    });

    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(result.get("u1")?.workedWeekMinutes).toBe(60);
    expect(result.get("u2")?.workedWeekMinutes).toBe(30);
    // u3 não apareceu no groupBy (0 segundos na semana) — 0, nunca undefined.
    expect(result.get("u3")?.workedWeekMinutes).toBe(0);
  });

  it("pessoas em fusos DIFERENTES → 1 chamada por janela de semana distinta, nunca 1 por pessoa", async () => {
    const groupBy = vi.fn().mockResolvedValue([]);
    const fakeDb = { taskTimeEntry: { groupBy } } as unknown as FakeDb;

    const people = [
      {
        userId: "sp1",
        schedule: fakeSchedule({
          userId: "sp1",
          timezone: "America/Sao_Paulo",
        }),
      },
      {
        userId: "sp2",
        schedule: fakeSchedule({
          userId: "sp2",
          timezone: "America/Sao_Paulo",
        }),
      },
      {
        userId: "tokyo",
        schedule: fakeSchedule({ userId: "tokyo", timezone: "Asia/Tokyo" }),
      },
    ];

    await getWeeklyTargetProgressBatch(fakeDb, {
      tenantId: "leadforge",
      space: "marketing",
      people,
    });

    // sp1+sp2 dividem 1 chamada (mesmo fuso → mesma janela); tokyo gera a 2ª
    // — nunca 3 (1 por pessoa).
    expect(groupBy).toHaveBeenCalledTimes(2);
  });

  it("sem pessoas → não chama o banco", async () => {
    const groupBy = vi.fn();
    const fakeDb = { taskTimeEntry: { groupBy } } as unknown as FakeDb;

    const result = await getWeeklyTargetProgressBatch(fakeDb, {
      tenantId: "leadforge",
      space: "marketing",
      people: [],
    });

    expect(groupBy).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
  });
});
