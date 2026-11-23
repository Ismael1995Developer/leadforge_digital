import { describe, expect, it } from "vitest";
import {
  ageOn,
  birthDateToDbValue,
  checkBirthDate,
  civilToday,
  parseBirthDate,
  UNDERAGE_MESSAGE,
} from "./age";

// 23/11/2026, 12h em São Paulo.
const NOW = new Date("2026-11-23T15:00:00Z");

describe("checkBirthDate — Feature-049", () => {
  it("recusa quem tem 17 anos", () => {
    const r = checkBirthDate("2009-01-10", NOW);
    expect(r).toEqual({
      ok: false,
      problem: "underage",
      message: UNDERAGE_MESSAGE,
    });
  });

  it("aceita quem completa 18 anos hoje", () => {
    const r = checkBirthDate("2008-11-23", NOW);
    expect(r.ok && r.age).toBe(18);
  });

  it("recusa quem completa 18 anos amanhã", () => {
    const r = checkBirthDate("2008-11-24", NOW);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problem).toBe("underage");
  });

  it("aceita quem tem 18 anos completos", () => {
    const r = checkBirthDate("2008-01-01", NOW);
    expect(r).toMatchObject({ ok: true, isoDate: "2008-01-01", age: 18 });
  });

  it("recusa data futura", () => {
    const r = checkBirthDate("2026-11-24", NOW);
    expect(!r.ok && r.problem).toBe("future");
  });

  it.each([
    "2000-02-31",
    "2001-02-29",
    "2000-13-01",
    "2000-00-10",
    "23/11/2000",
    "",
    "abc",
    "2000-1-1",
  ])("recusa data inválida %s", (input) => {
    const r = checkBirthDate(input, NOW);
    expect(!r.ok && r.problem).toBe("invalid");
  });

  it("recusa valor que não é texto (payload alterado)", () => {
    for (const input of [null, undefined, 20000101, {}, ["2000-01-01"]]) {
      const r = checkBirthDate(input, NOW);
      expect(!r.ok && r.problem).toBe("invalid");
    }
  });

  it("recusa ano anterior a 1900", () => {
    const r = checkBirthDate("1899-12-31", NOW);
    expect(!r.ok && r.problem).toBe("too_old");
  });

  it("usa o dia de São Paulo, não o do servidor em UTC", () => {
    // 24/11/2026 01h UTC = 23/11/2026 22h em São Paulo: ainda não é dia 24.
    const lateNight = new Date("2026-11-24T01:00:00Z");
    expect(civilToday(lateNight)).toEqual({ year: 2026, month: 11, day: 23 });
    const r = checkBirthDate("2008-11-24", lateNight);
    expect(!r.ok && r.problem).toBe("underage");
  });
});

describe("ageOn — 29 de fevereiro", () => {
  const leapBirth = { year: 2008, month: 2, day: 29 };

  it("em ano não bissexto, ainda não completou em 28/02", () => {
    expect(ageOn(leapBirth, { year: 2026, month: 2, day: 28 })).toBe(17);
  });

  it("em ano não bissexto, completa em 01/03", () => {
    expect(ageOn(leapBirth, { year: 2026, month: 3, day: 1 })).toBe(18);
  });

  it("em ano bissexto, completa em 29/02", () => {
    expect(
      ageOn(
        { year: 2004, month: 2, day: 29 },
        { year: 2028, month: 2, day: 29 },
      ),
    ).toBe(24);
    expect(
      ageOn(
        { year: 2004, month: 2, day: 29 },
        { year: 2028, month: 2, day: 28 },
      ),
    ).toBe(23);
  });

  it("aceita 29/02 de ano bissexto como data real", () => {
    expect(parseBirthDate("2004-02-29")).toEqual({
      year: 2004,
      month: 2,
      day: 29,
    });
  });
});

describe("birthDateToDbValue", () => {
  it("grava a meia-noite UTC da data, sem deslocar o dia", () => {
    expect(
      birthDateToDbValue({ year: 2000, month: 5, day: 7 }).toISOString(),
    ).toBe("2000-05-07T00:00:00.000Z");
  });
});
