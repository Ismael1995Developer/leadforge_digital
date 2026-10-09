import { describe, it, expect, afterEach } from "vitest";
import {
  startOfDay,
  addDays,
  toDateInputValue,
  addCalendarMonths,
  parseDateStr,
  nextDateStr,
  dateKeyInTimeZone,
  startOfOperationDayUtc,
} from "./dates";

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

describe("addDays", () => {
  it("1. soma dias positivos", () => {
    const d = addDays(new Date(2026, 7, 18), 5); // 18/ago + 5 = 23/ago
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(7);
    expect(d.getDate()).toBe(23);
  });

  it("2. atravessa virada de mês corretamente", () => {
    const d = addDays(new Date(2026, 7, 30), 5); // 30/ago + 5 = 4/set
    expect(d.getMonth()).toBe(8);
    expect(d.getDate()).toBe(4);
  });

  it("3. aceita n negativo (subtrai dias)", () => {
    const d = addDays(new Date(2026, 7, 3), -5); // 3/ago - 5 = 29/jul
    expect(d.getMonth()).toBe(6);
    expect(d.getDate()).toBe(29);
  });

  it("4. n=0 preserva a mesma data", () => {
    const base = new Date(2026, 7, 18, 10, 30);
    const d = addDays(base, 0);
    expect(d.getDate()).toBe(18);
  });

  it("5. não muta o argumento original", () => {
    const original = new Date(2026, 7, 18);
    const originalTime = original.getTime();
    addDays(original, 10);
    expect(original.getTime()).toBe(originalTime);
  });

  it("6. sem argumento, usa agora como base", () => {
    const now = new Date();
    const d = addDays(undefined, 1);
    const expected = new Date(now);
    expected.setDate(expected.getDate() + 1);
    expect(d.getDate()).toBe(expected.getDate());
  });
});

describe("toDateInputValue", () => {
  it("1. formata como YYYY-MM-DD (fuso local)", () => {
    expect(toDateInputValue(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("2. preenche mês/dia com zero à esquerda", () => {
    expect(toDateInputValue(new Date(2026, 8, 9))).toBe("2026-09-09");
  });

  it("3. ida e volta com addDays produz a data esperada", () => {
    const base = new Date(2026, 0, 28);
    expect(toDateInputValue(addDays(base, 5))).toBe("2026-02-02");
  });
});

describe("addCalendarMonths", () => {
  const ORIGINAL_TZ = process.env.TZ;
  afterEach(() => {
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });

  it("1. soma meses simples", () => {
    const d = addCalendarMonths(new Date(2026, 4, 10), 2); // 10/mai + 2 = 10/jul
    expect(toDateInputValue(d)).toBe("2026-07-10");
  });

  it("2. clampa overflow de mês (31/jan + 1 mês = 28/fev, 2026 não é bissexto)", () => {
    const d = addCalendarMonths(new Date(2026, 0, 31), 1);
    expect(toDateInputValue(d)).toBe("2026-02-28");
  });

  it("3. clampa corretamente em ano bissexto (31/jan/2028 + 1 mês = 29/fev)", () => {
    const d = addCalendarMonths(new Date(2028, 0, 31), 1);
    expect(toDateInputValue(d)).toBe("2028-02-29");
  });

  it("4. atravessa virada de ano", () => {
    const d = addCalendarMonths(new Date(2026, 10, 15), 2); // 15/nov + 2 = 15/jan/2027
    expect(toDateInputValue(d)).toBe("2027-01-15");
  });

  it("5. resultado consistente independente do fuso do processo (bridge UTC/local correta)", () => {
    // Sem a ponte via Date.UTC, passar uma data local direto pro addMonths
    // (que lê getters UTC) erraria o dia em fusos com offset positivo
    // (ex.: Pacific/Kiritimati, UTC+14) — este teste prova que não erra.
    process.env.TZ = "Pacific/Kiritimati";
    const d = addCalendarMonths(new Date(2026, 0, 31), 1);
    expect(toDateInputValue(d)).toBe("2026-02-28");
  });
});

describe("parseDateStr", () => {
  it("decompõe 'YYYY-MM-DD' em partes numéricas", () => {
    expect(parseDateStr("2026-03-09")).toEqual({
      year: 2026,
      month: 3,
      day: 9,
    });
  });
});

describe("nextDateStr", () => {
  it("dia seguinte dentro do mesmo mês", () => {
    expect(nextDateStr("2026-03-09")).toBe("2026-03-10");
  });

  it("atravessa virada de mês", () => {
    expect(nextDateStr("2026-03-31")).toBe("2026-04-01");
  });

  it("atravessa virada de ano", () => {
    expect(nextDateStr("2026-12-31")).toBe("2027-01-01");
  });

  it("respeita ano bissexto (29/fev existe em 2028)", () => {
    expect(nextDateStr("2028-02-28")).toBe("2028-02-29");
  });

  it("é aritmética de calendário em UTC — nunca a hora local do processo", () => {
    const ORIGINAL_TZ = process.env.TZ;
    process.env.TZ = "Pacific/Kiritimati"; // UTC+14
    try {
      expect(nextDateStr("2026-03-09")).toBe("2026-03-10");
    } finally {
      if (ORIGINAL_TZ === undefined) delete process.env.TZ;
      else process.env.TZ = ORIGINAL_TZ;
    }
  });
});

describe("dia da operação (fuso da empresa, não do servidor)", () => {
  const TZ = "America/Sao_Paulo";

  it("22h30 em São Paulo ainda é o mesmo dia, mesmo já sendo o dia seguinte em UTC", () => {
    const lateEvening = new Date("2026-10-21T01:30:00Z"); // 20/10 22:30 em SP
    expect(dateKeyInTimeZone(lateEvening, TZ)).toBe("2026-10-20");
    expect(startOfOperationDayUtc(lateEvening, TZ).toISOString()).toBe(
      "2026-10-20T00:00:00.000Z",
    );
  });

  it("00h30 em São Paulo já é o dia seguinte", () => {
    const afterMidnight = new Date("2026-10-21T03:30:00Z"); // 21/10 00:30 em SP
    expect(dateKeyInTimeZone(afterMidnight, TZ)).toBe("2026-10-21");
    expect(startOfOperationDayUtc(afterMidnight, TZ).toISOString()).toBe(
      "2026-10-21T00:00:00.000Z",
    );
  });

  it("corte de vencida: vencimento de hoje não está vencido; o de ontem está", () => {
    const now = new Date("2026-10-21T01:30:00Z"); // 20/10 22:30 em SP
    const cut = startOfOperationDayUtc(now, TZ);
    expect(new Date("2026-10-20T00:00:00Z") < cut).toBe(false);
    expect(new Date("2026-10-19T00:00:00Z") < cut).toBe(true);
  });
});
