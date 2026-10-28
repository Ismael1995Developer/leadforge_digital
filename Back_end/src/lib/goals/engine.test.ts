/**
 * Motor de Metas (GOALS.1) — testes da matemática pura. Valores sempre
 * inteiros na unidade-base: centavos para R$, minutos para horas, unidades
 * para contagem. Os exemplos numerados seguem a lista do briefing do GOALS.1.
 */

import { describe, expect, it } from "vitest";
import {
  annualProgress,
  ceilDiv,
  classifyGoalStatus,
  classifyRatioGoal,
  distributeAnnualTarget,
  GOAL_LIMITS,
  linearForecast,
  monthlyGoalProgress,
  percentBps,
  portfolioForecast,
  rateBps,
  requiredMonthTarget,
  requiredPerDay,
  reverseFunnel,
  roundDiv,
  todayGoal,
  weeklyGoalProgress,
  type Forecast,
  type PeriodDays,
} from "./engine";

/** Mês aberto, hoje contável: 21 dias, 12 decorridos (hoje incluso), 10 restantes (hoje incluso). */
function openDays(overrides: Partial<PeriodDays> = {}): PeriodDays {
  return {
    totalDays: 21,
    elapsedDays: 12,
    remainingDaysIncludingToday: 10,
    todayIsCountedDay: true,
    nextCountedDayKey: "2026-10-15",
    periodEnded: false,
    ...overrides,
  };
}

function exact(value: number): Forecast {
  return portfolioForecast({
    received: value,
    openDueUntilPeriodEnd: 0,
    overdue: 0,
  });
}

describe("aritmética inteira", () => {
  it("ceilDiv e roundDiv não usam float para arredondar", () => {
    expect(ceilDiv(10, 5)).toBe(2);
    expect(ceilDiv(11, 5)).toBe(3);
    expect(ceilDiv(0, 5)).toBe(0);
    expect(roundDiv(5, 2)).toBe(3); // meio para cima
    expect(roundDiv(4, 3)).toBe(1);
    expect(percentBps(1, 3)).toBe(3333);
    expect(percentBps(5, 0)).toBeNull();
  });

  it("recusa valor fracionário ou negativo na unidade-base", () => {
    expect(() => ceilDiv(1.5, 2)).toThrow(RangeError);
    expect(() => ceilDiv(-1, 2)).toThrow(RangeError);
    expect(() => ceilDiv(1, 0)).toThrow(RangeError);
    expect(() => distributeAnnualTarget(100.5)).toThrow(RangeError);
    expect(() =>
      requiredMonthTarget({
        annualTarget: 1000,
        month: 13,
        realizedPreviousMonths: 0,
      }),
    ).toThrow(RangeError);
  });
});

describe("rateio anual — meta original", () => {
  it("(2) distribuição uniforme: R$ 300.000 → R$ 25.000 por mês, soma exata", () => {
    const months = distributeAnnualTarget(30_000_000);
    expect(months).toEqual(Array(12).fill(2_500_000));
    expect(months.reduce((a, b) => a + b, 0)).toBe(30_000_000);
  });

  it("(3) centavos com resto: o que sobra vai, 1 a 1, para os primeiros meses; a soma nunca perde centavo", () => {
    expect(distributeAnnualTarget(100)).toEqual([
      9, 9, 9, 9, 8, 8, 8, 8, 8, 8, 8, 8,
    ]);
    const odd = distributeAnnualTarget(12_000_005);
    expect(odd.slice(0, 5)).toEqual(Array(5).fill(1_000_001));
    expect(odd.slice(5)).toEqual(Array(7).fill(1_000_000));
    expect(odd.reduce((a, b) => a + b, 0)).toBe(12_000_005);
  });

  it("pesos (sazonalidade): 5%…20% em bps, soma exata mesmo com total ímpar", () => {
    const weights = [
      500, 500, 500, 500, 500, 500, 500, 1000, 1000, 1000, 1500, 2000,
    ];
    const months = distributeAnnualTarget(30_000_000, weights);
    expect(months[0]).toBe(1_500_000);
    expect(months[11]).toBe(6_000_000);
    const odd = distributeAnnualTarget(30_000_007, weights);
    expect(odd.reduce((a, b) => a + b, 0)).toBe(30_000_007);
  });

  it("pesos inválidos: quantidade errada ou todos zero", () => {
    expect(() => distributeAnnualTarget(100, [1, 1, 1])).toThrow(RangeError);
    expect(() => distributeAnnualTarget(100, Array(12).fill(0))).toThrow(
      RangeError,
    );
  });
});

describe("meta necessária — recalcula o ritmo pelo realizado anterior", () => {
  it("(1) 120.000 anual, 60.000 realizado até agosto, setembro → 15.000/mês (e não 10.000)", () => {
    expect(
      requiredMonthTarget({
        annualTarget: 120_000,
        month: 9,
        realizedPreviousMonths: 60_000,
      }),
    ).toBe(15_000);
    expect(120_000 / 12).toBe(10_000);
  });

  it("(1) o mesmo cenário pelo progresso anual: o parcial de setembro não mexe na meta de setembro", () => {
    const progress = annualProgress({
      annualTarget: 120_000,
      realizedByMonth: [...Array(8).fill(7_500), 3_000],
      currentMonth: 9,
    });
    expect(progress.realizedPreviousMonths).toBe(60_000);
    expect(progress.realizedYearToDate).toBe(63_000);
    expect(progress.remaining).toBe(57_000);
    expect(progress.remainingMonths).toBe(4);
    expect(progress.requiredCurrentMonth).toBe(15_000);
    expect(progress.originalByMonth[8]).toBe(10_000);
    expect(progress.percentBps).toBe(5250);
  });

  it("remainingMonths ignora meses com peso 0 (ano operacional)", () => {
    const weights = [...Array(9).fill(0), 1, 1, 1];
    const progress = annualProgress({
      annualTarget: 90_000,
      weights,
      realizedByMonth: [...Array(9).fill(0), 5_000],
      currentMonth: 10,
    });
    expect(progress.remainingMonths).toBe(3);
    expect(progress.requiredCurrentMonth).toBe(30_000);
  });

  it("arredonda para cima quando não divide exato (é recomendação)", () => {
    expect(
      requiredMonthTarget({
        annualTarget: 100_001,
        month: 9,
        realizedPreviousMonths: 0,
      }),
    ).toBe(25_001);
  });

  it("com pesos: o mês recebe a fração dele sobre os meses que restam", () => {
    const weights = [
      500, 500, 500, 500, 500, 500, 500, 1000, 1000, 1000, 1500, 2000,
    ];
    // Restam set–dez: pesos 1000+1000+1500+2000 = 5500; setembro = 1000/5500.
    expect(
      requiredMonthTarget({
        annualTarget: 30_000_000,
        month: 9,
        realizedPreviousMonths: 19_000_000,
        weights,
      }),
    ).toBe(2_000_000);
  });

  it("meses restantes todos com peso zero: divide o restante igual entre eles", () => {
    const weights = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0];
    expect(
      requiredMonthTarget({
        annualTarget: 1_000,
        month: 11,
        realizedPreviousMonths: 800,
        weights,
      }),
    ).toBe(100);
  });

  it("(22) meta anual zero: tudo zero, sem divisão por zero", () => {
    expect(distributeAnnualTarget(0)).toEqual(Array(12).fill(0));
    expect(
      requiredMonthTarget({
        annualTarget: 0,
        month: 3,
        realizedPreviousMonths: 0,
      }),
    ).toBe(0);
    const progress = annualProgress({
      annualTarget: 0,
      realizedByMonth: [0, 0, 0],
      currentMonth: 3,
    });
    expect(progress.percentBps).toBeNull();
    expect(progress.remaining).toBe(0);
    expect(
      classifyGoalStatus({
        target: 0,
        realized: 0,
        forecast: exact(0),
        periodEnded: false,
      }),
    ).toBe("ACHIEVED");
    expect(
      classifyGoalStatus({
        target: 0,
        realized: 5,
        forecast: exact(5),
        periodEnded: false,
      }),
    ).toBe("EXCEEDED");
  });

  it("(23) realizado acima da anual: nada falta, meta necessária zero", () => {
    const progress = annualProgress({
      annualTarget: 120_000,
      realizedByMonth: [...Array(9).fill(14_500), 4_500],
      currentMonth: 10,
    });
    expect(progress.realizedYearToDate).toBe(135_000);
    expect(progress.remaining).toBe(0);
    expect(progress.requiredCurrentMonth).toBe(0);
    expect(progress.percentBps).toBe(11250);
    expect(
      classifyGoalStatus({
        target: 120_000,
        realized: progress.realizedYearToDate,
        forecast: exact(progress.realizedYearToDate),
        periodEnded: false,
      }),
    ).toBe("EXCEEDED");
  });

  it("(24) ano já concluído: sem meses restantes nem meta necessária; abaixo da anual = NOT_ACHIEVED", () => {
    const progress = annualProgress({
      annualTarget: 120_000,
      realizedByMonth: Array(12).fill(9_000),
      currentMonth: null,
    });
    expect(progress.yearEnded).toBe(true);
    expect(progress.remainingMonths).toBe(0);
    expect(progress.requiredCurrentMonth).toBeNull();
    expect(progress.realizedYearToDate).toBe(108_000);
    expect(progress.remaining).toBe(12_000);
    expect(
      classifyGoalStatus({
        target: 120_000,
        realized: 108_000,
        forecast: exact(108_000),
        periodEnded: true,
      }),
    ).toBe("NOT_ACHIEVED");
  });

  it("recusa realizado de mês que ainda não começou", () => {
    expect(() =>
      annualProgress({
        annualTarget: 1_000,
        realizedByMonth: [1, 1, 1, 1],
        currentMonth: 3,
      }),
    ).toThrow(RangeError);
  });
});

describe("mês e hoje", () => {
  it("(4) meta 20.000, realizado 8.000, 10 dias úteis restantes → R$ 1.200/dia", () => {
    const progress = monthlyGoalProgress({
      targetOriginal: 2_000_000,
      targetRequired: 2_000_000,
      realized: 800_000,
      realizedBeforeToday: 800_000,
      days: openDays(),
    });
    expect(progress.remaining).toBe(1_200_000);
    expect(progress.requiredPerDay).toEqual({
      state: "OPEN",
      perDay: 120_000,
      perDayTenths: 1_200_000,
      days: 10,
    });
    expect(progress.today).toEqual({
      state: "OPEN",
      target: 120_000,
      targetTenths: 1_200_000,
      done: 0,
      remaining: 120_000,
    });
    expect(progress.percentBps).toBe(4000);
  });

  it("(5) horas: meta 160h, realizado 92h43, 8 dias → falta 67h17 e 8h25/dia (minutos, para cima)", () => {
    const progress = monthlyGoalProgress({
      targetOriginal: 160 * 60,
      targetRequired: 160 * 60,
      realized: 92 * 60 + 43,
      realizedBeforeToday: 92 * 60 + 43,
      days: openDays({ remainingDaysIncludingToday: 8, elapsedDays: 14 }),
    });
    expect(progress.remaining).toBe(67 * 60 + 17);
    expect(
      progress.requiredPerDay.state === "OPEN" &&
        progress.requiredPerDay.perDay,
    ).toBe(8 * 60 + 25);
    expect(requiredPerDay(67 * 60 + 17, 8).perDay).toBe(505);
  });

  it("(5) dinheiro: R$ 1.893,35 em 8 dias → R$ 236,67/dia (centavo para cima)", () => {
    expect(requiredPerDay(189_335, 8).perDay).toBe(23_667);
    const progress = monthlyGoalProgress({
      targetOriginal: 500_000,
      targetRequired: 500_000,
      realized: 310_665,
      realizedBeforeToday: 310_665,
      days: openDays({ remainingDaysIncludingToday: 8, elapsedDays: 14 }),
    });
    expect(progress.remaining).toBe(189_335);
    expect(progress.today.state === "OPEN" && progress.today.target).toBe(
      23_667,
    );
  });

  it("contagem: 6 clientes em 12 dias → 0,5/dia (décimos) e 3/semana", () => {
    expect(requiredPerDay(6, 12)).toEqual({ perDay: 1, perDayTenths: 5 });
    const week = weeklyGoalProgress({
      targetRequired: 10,
      realizedBeforeWeek: 4,
      realized: 4,
      week: {
        totalDays: 5,
        elapsedDays: 1,
        remainingDaysIncludingToday: 5,
        monthRemainingDaysAtWeekStart: 12,
      },
    });
    expect(week.target).toBe(3);
    expect(week.targetTenths).toBe(25);
  });

  it("a meta de hoje é fixa durante o dia: produzir hoje reduz a falta, não a meta", () => {
    const today = todayGoal({
      target: 2_000_000,
      realized: 850_000,
      realizedBeforeToday: 800_000,
      days: openDays(),
    });
    expect(today).toEqual({
      state: "OPEN",
      target: 120_000,
      targetTenths: 1_200_000,
      done: 50_000,
      remaining: 70_000,
    });
  });

  it("(11) hoje não é dia útil: ritmo a partir do próximo dia útil, sem meta de hoje", () => {
    const progress = monthlyGoalProgress({
      targetOriginal: 2_000_000,
      targetRequired: 2_000_000,
      realized: 1_400_000,
      realizedBeforeToday: 1_400_000,
      days: openDays({
        todayIsCountedDay: false,
        elapsedDays: 16,
        remainingDaysIncludingToday: 5,
        nextCountedDayKey: "2026-10-26",
      }),
    });
    expect(progress.requiredPerDay).toEqual({
      state: "FROM_NEXT_COUNTED_DAY",
      perDay: 120_000,
      perDayTenths: 1_200_000,
      days: 5,
      nextCountedDayKey: "2026-10-26",
    });
    expect(progress.today).toEqual({
      state: "NOT_A_COUNTED_DAY",
      nextCountedDayKey: "2026-10-26",
    });
  });

  it("(12) zero dias úteis restantes: estado explícito, sem divisão por zero", () => {
    const progress = monthlyGoalProgress({
      targetOriginal: 2_000_000,
      targetRequired: 2_000_000,
      realized: 1_900_000,
      realizedBeforeToday: 1_900_000,
      days: openDays({
        todayIsCountedDay: false,
        elapsedDays: 21,
        remainingDaysIncludingToday: 0,
        nextCountedDayKey: null,
      }),
    });
    expect(progress.requiredPerDay).toEqual({
      state: "NO_DAYS_LEFT",
      remaining: 100_000,
    });
    expect(progress.today).toEqual({ state: "NO_DAYS_LEFT" });
  });

  it("período encerrado abaixo da meta: NOT_ACHIEVED, sem ritmo nem meta de hoje", () => {
    const progress = monthlyGoalProgress({
      targetOriginal: 2_000_000,
      targetRequired: 2_000_000,
      realized: 1_500_000,
      realizedBeforeToday: 1_500_000,
      days: openDays({
        elapsedDays: 21,
        remainingDaysIncludingToday: 0,
        todayIsCountedDay: false,
        nextCountedDayKey: null,
        periodEnded: true,
      }),
    });
    expect(progress.status).toBe("NOT_ACHIEVED");
    expect(progress.requiredPerDay).toEqual({ state: "PERIOD_ENDED" });
    expect(progress.today).toEqual({ state: "PERIOD_ENDED" });
    expect(progress.gap).toBe(-500_000);
  });

  it("meta original e necessária andam separadas: a original nunca muda por desempenho", () => {
    const progress = monthlyGoalProgress({
      targetOriginal: 1_000_000,
      targetRequired: 1_350_000,
      realized: 600_000,
      realizedBeforeToday: 600_000,
      days: openDays(),
    });
    expect(progress.targetOriginal).toBe(1_000_000);
    expect(progress.remaining).toBe(750_000);
    expect(
      progress.requiredPerDay.state === "OPEN" &&
        progress.requiredPerDay.perDay,
    ).toBe(75_000);
  });

  it("recusa realizado antes de hoje maior que o realizado do mês", () => {
    expect(() =>
      monthlyGoalProgress({
        targetOriginal: 1,
        targetRequired: 1,
        realized: 10,
        realizedBeforeToday: 11,
        days: openDays(),
      }),
    ).toThrow(RangeError);
  });
});

describe("semana", () => {
  it("meta da semana = restante antes da semana ÷ dias restantes × dias da semana (20k/8k/10/5 → 6.000)", () => {
    const week = weeklyGoalProgress({
      targetRequired: 20_000,
      realizedBeforeWeek: 8_000,
      realized: 9_500,
      week: {
        totalDays: 5,
        elapsedDays: 2,
        remainingDaysIncludingToday: 4,
        monthRemainingDaysAtWeekStart: 10,
      },
    });
    expect(week.state).toBe("OPEN");
    expect(week.target).toBe(6_000);
    expect(week.realized).toBe(1_500);
    expect(week.remaining).toBe(4_500);
    expect(week.forecast.available).toBe(false); // 2 dias < 3
    expect(week.status).toBe("START");
  });

  it("(6) semana que cruza o mês: só os dias deste mês entram (os do seguinte são da meta de lá)", () => {
    // Semana 26/10–01/11/2026 recortada a 26–31/10: 5 dias úteis, todos os
    // que restam no mês — a meta da semana é tudo o que falta.
    const week = weeklyGoalProgress({
      targetRequired: 2_000_000,
      realizedBeforeWeek: 1_400_000,
      realized: 1_600_000,
      week: {
        totalDays: 5,
        elapsedDays: 4,
        remainingDaysIncludingToday: 2,
        monthRemainingDaysAtWeekStart: 5,
      },
    });
    expect(week.target).toBe(600_000);
    expect(week.remaining).toBe(400_000);
    expect(week.forecast.available && week.forecast.value).toBe(250_000);
    expect(week.status).toBe("OFF_TRACK");
  });

  it("semana sem dia útil dentro do mês: estado explícito, meta zero", () => {
    const week = weeklyGoalProgress({
      targetRequired: 1_000,
      realizedBeforeWeek: 0,
      realized: 0,
      week: {
        totalDays: 0,
        elapsedDays: 0,
        remainingDaysIncludingToday: 0,
        monthRemainingDaysAtWeekStart: 21,
      },
    });
    expect(week.state).toBe("NO_DAYS_IN_WEEK");
    expect(week.target).toBe(0);
  });
});

describe("projeção", () => {
  it("(13) antes do 3º dia útil: indisponível (START) — nunca extrapola 1 ou 2 dias", () => {
    for (const elapsedDays of [1, 2]) {
      const forecast = linearForecast({
        realized: 500_000,
        elapsedDays,
        totalDays: 21,
      });
      expect(forecast).toEqual({
        kind: "LINEAR",
        available: false,
        reason: "TOO_EARLY",
        minElapsedDays: GOAL_LIMITS.minElapsedDaysForLinearForecast,
      });
      expect(
        classifyGoalStatus({
          target: 2_000_000,
          realized: 500_000,
          forecast,
          periodEnded: false,
        }),
      ).toBe("START");
    }
  });

  it("(14) a partir do 3º dia útil: ritmo = realizado ÷ decorridos; projeção = ritmo × total", () => {
    const forecast = linearForecast({
      realized: 300_000,
      elapsedDays: 3,
      totalDays: 21,
    });
    expect(forecast).toMatchObject({
      kind: "LINEAR",
      available: true,
      value: 2_100_000,
      pacePerDay: 100_000,
    });
  });

  it("exemplo do briefing: R$ 8.000 em 12 dias úteis de 22 → R$ 14.666,67 e FORA DO RITMO", () => {
    const forecast = linearForecast({
      realized: 800_000,
      elapsedDays: 12,
      totalDays: 22,
    });
    expect(forecast).toMatchObject({ value: 1_466_667, pacePerDay: 66_667 });
    expect(
      classifyGoalStatus({
        target: 2_000_000,
        realized: 800_000,
        forecast,
        periodEnded: false,
      }),
    ).toBe("OFF_TRACK");
  });

  it("período inteiro decorrido: a projeção é o próprio realizado, mesmo com menos de 3 dias", () => {
    const forecast = linearForecast({
      realized: 70,
      elapsedDays: 2,
      totalDays: 2,
    });
    expect(forecast.available && forecast.value).toBe(70);
  });

  it("período sem dia contável: projeção indisponível", () => {
    expect(
      linearForecast({ realized: 0, elapsedDays: 0, totalDays: 0 }),
    ).toMatchObject({ available: false, reason: "NO_DAYS" });
  });

  it("carteira: recebido + a receber até o fim do mês; o vencido fica à parte", () => {
    const forecast = portfolioForecast({
      received: 800_000,
      openDueUntilPeriodEnd: 900_000,
      overdue: 150_000,
    });
    expect(forecast).toMatchObject({
      kind: "PORTFOLIO",
      value: 1_700_000,
      overdue: 150_000,
    });
    const progress = monthlyGoalProgress({
      targetOriginal: 2_000_000,
      targetRequired: 2_000_000,
      realized: 800_000,
      realizedBeforeToday: 800_000,
      days: openDays({ elapsedDays: 1, remainingDaysIncludingToday: 21 }),
      portfolio: {
        received: 800_000,
        openDueUntilPeriodEnd: 900_000,
        overdue: 150_000,
      },
    });
    // Carteira não depende do 3º dia útil: é um fato, não uma extrapolação.
    expect(progress.forecast.available).toBe(true);
    expect(progress.gap).toBe(-300_000);
    expect(progress.status).toBe("ATTENTION"); // 85%
  });
});

describe("status (D10)", () => {
  const linear = (realized: number) =>
    linearForecast({ realized, elapsedDays: 10, totalDays: 20 });
  const status = (realized: number, forecast: Forecast) =>
    classifyGoalStatus({
      target: 1_000,
      realized,
      forecast,
      periodEnded: false,
    });

  it("(15) 0,80: projeção 80% é ATENÇÃO; 79,8% é FORA DO RITMO", () => {
    expect(status(400, linear(400))).toBe("ATTENTION");
    expect(status(399, linear(399))).toBe("OFF_TRACK");
  });

  it("(16) 0,95: projeção 95% é NO RITMO; 94,8% é ATENÇÃO", () => {
    expect(status(475, linear(475))).toBe("ON_TRACK");
    expect(status(474, linear(474))).toBe("ATTENTION");
  });

  it("(17) 1,00: realizado igual à meta é ATINGIDA; 1 abaixo, ainda pelo ritmo", () => {
    expect(status(1_000, exact(1_000))).toBe("ACHIEVED");
    expect(status(999, exact(2_000))).toBe("ON_TRACK");
  });

  it("(18) 1,10: 110% é SUPERADA; 109,9% é ATINGIDA", () => {
    expect(status(1_100, exact(1_100))).toBe("EXCEEDED");
    expect(status(1_099, exact(1_099))).toBe("ACHIEVED");
  });

  it("compara a projeção EXATA, não a arredondada: 49/3 ≈ 16,33 sobre 17 é NO RITMO (16 seria ATENÇÃO)", () => {
    const forecast = linearForecast({
      realized: 7,
      elapsedDays: 3,
      totalDays: 7,
    });
    expect(forecast.available && forecast.value).toBe(16);
    expect(
      classifyGoalStatus({
        target: 17,
        realized: 7,
        forecast,
        periodEnded: false,
      }),
    ).toBe("ON_TRACK");
  });
});

describe("métrica de taxa — separada da soma", () => {
  const sample = { numerator: 10, denominator: 40 };

  it("(21) compara o valor atual com o alvo, sem ritmo diário", () => {
    expect(rateBps(sample)).toBe(2500);
    expect(classifyRatioGoal({ current: 2500, target: 2500, sample })).toBe(
      "ACHIEVED",
    );
    expect(classifyRatioGoal({ current: 2250, target: 2500, sample })).toBe(
      "ATTENTION",
    );
    expect(classifyRatioGoal({ current: 2249, target: 2500, sample })).toBe(
      "OFF_TRACK",
    );
  });

  it("(21) amostra abaixo do mínimo (20 no denominador, 5 no numerador): INSUFFICIENT_SAMPLE", () => {
    expect(
      classifyRatioGoal({
        current: 5000,
        target: 2500,
        sample: { numerator: 4, denominator: 40 },
      }),
    ).toBe("INSUFFICIENT_SAMPLE");
    expect(
      classifyRatioGoal({
        current: 5000,
        target: 2500,
        sample: { numerator: 10, denominator: 19 },
      }),
    ).toBe("INSUFFICIENT_SAMPLE");
  });
});

describe("funil reverso", () => {
  const proposalToSale = { numerator: 10, denominator: 40 }; // 25%
  const leadToProposal = { numerator: 40, denominator: 200 }; // 20%

  it("(19) 10 vendas a 25% → 40 propostas; a 20% → 200 leads", () => {
    expect(
      reverseFunnel({ remainingSales: 10, proposalToSale, leadToProposal }),
    ).toEqual({
      requiredSales: 10,
      requiredProposals: 40,
      requiredLeads: 200,
      stoppedAt: null,
      reason: null,
      proposalToSaleBps: 2500,
      leadToProposalBps: 2000,
    });
  });

  it("(19) a partir de R$: R$ 20.000 ÷ ticket R$ 2.000 → 10 vendas; arredonda para cima", () => {
    const result = reverseFunnel({
      remainingRevenue: 2_000_000,
      averageTicket: 200_000,
      proposalToSale,
      leadToProposal,
    });
    expect(result.requiredSales).toBe(10);
    expect(result.requiredLeads).toBe(200);
    expect(
      reverseFunnel({
        remainingRevenue: 2_000_001,
        averageTicket: 200_000,
        proposalToSale,
        leadToProposal,
      }).requiredSales,
    ).toBe(11);
  });

  it("(20) amostra insuficiente: a cadeia para na etapa e não inventa taxa", () => {
    expect(
      reverseFunnel({
        remainingSales: 10,
        proposalToSale: { numerator: 10, denominator: 19 },
        leadToProposal,
      }),
    ).toMatchObject({
      requiredSales: 10,
      requiredProposals: null,
      requiredLeads: null,
      stoppedAt: "PROPOSALS",
      reason: "INSUFFICIENT_SAMPLE",
    });
    expect(
      reverseFunnel({
        remainingSales: 10,
        proposalToSale,
        leadToProposal: { numerator: 4, denominator: 200 },
      }),
    ).toMatchObject({
      requiredProposals: 40,
      requiredLeads: null,
      stoppedAt: "LEADS",
      reason: "INSUFFICIENT_SAMPLE",
    });
    expect(
      reverseFunnel({
        remainingSales: 10,
        proposalToSale: null,
        leadToProposal,
      }).stoppedAt,
    ).toBe("PROPOSALS");
  });

  it("sem ticket confiável (D3), não converte R$ em vendas", () => {
    expect(
      reverseFunnel({
        remainingRevenue: 2_000_000,
        averageTicket: null,
        proposalToSale,
        leadToProposal,
      }),
    ).toMatchObject({
      requiredSales: null,
      stoppedAt: "SALES",
      reason: "NO_RELIABLE_TICKET",
    });
  });

  it("nada falta: zero em todas as etapas, mesmo sem amostra", () => {
    expect(
      reverseFunnel({
        remainingRevenue: 0,
        averageTicket: null,
        proposalToSale: null,
        leadToProposal: null,
      }),
    ).toMatchObject({
      requiredSales: 0,
      requiredProposals: 0,
      requiredLeads: 0,
      stoppedAt: null,
    });
  });

  it("taxa acima de 100% (venda sem proposta) é limitada a 100%: nunca menos propostas que vendas", () => {
    expect(
      reverseFunnel({
        remainingSales: 10,
        proposalToSale: { numerator: 30, denominator: 20 },
        leadToProposal,
      }).requiredProposals,
    ).toBe(10);
  });

  it("exige R$ OU vendas, nunca os dois", () => {
    expect(() =>
      reverseFunnel({
        remainingSales: 1,
        remainingRevenue: 1,
        proposalToSale,
        leadToProposal,
      }),
    ).toThrow(RangeError);
  });
});
