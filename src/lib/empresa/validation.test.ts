/**
 * Testes puros dos schemas Zod de horário de funcionamento e exceções de
 * calendário (Tickets 2C, etapa 3). Sem Prisma, sem rota.
 */

import { describe, expect, it } from "vitest";
import {
  createCalendarExceptionSchema,
  updateBusinessHoursSchema,
} from "./validation";

const VALID_HOURS = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: "America/Sao_Paulo",
};

describe("updateBusinessHoursSchema", () => {
  it("aceita a configuração padrão", () => {
    expect(updateBusinessHoursSchema.safeParse(VALID_HOURS).success).toBe(true);
  });

  it("aceita businessDays vazio (o motor cai para dias corridos, não é erro)", () => {
    const result = updateBusinessHoursSchema.safeParse({
      ...VALID_HOURS,
      businessDays: [],
    });
    expect(result.success).toBe(true);
  });

  it("rejeita dia da semana fora de 0-6", () => {
    const result = updateBusinessHoursSchema.safeParse({
      ...VALID_HOURS,
      businessDays: [7],
    });
    expect(result.success).toBe(false);
  });

  it("rejeita dias repetidos", () => {
    const result = updateBusinessHoursSchema.safeParse({
      ...VALID_HOURS,
      businessDays: [1, 1, 2],
    });
    expect(result.success).toBe(false);
  });

  it("rejeita horário fora do formato HH:MM", () => {
    for (const bad of ["8:00", "08:0", "25:00", "08:60", "abc"]) {
      expect(
        updateBusinessHoursSchema.safeParse({
          ...VALID_HOURS,
          businessStart: bad,
        }).success,
        bad,
      ).toBe(false);
    }
  });

  it("rejeita término antes ou igual ao início", () => {
    expect(
      updateBusinessHoursSchema.safeParse({
        ...VALID_HOURS,
        businessStart: "18:00",
        businessEnd: "08:00",
      }).success,
    ).toBe(false);
    expect(
      updateBusinessHoursSchema.safeParse({
        ...VALID_HOURS,
        businessStart: "08:00",
        businessEnd: "08:00",
      }).success,
    ).toBe(false);
  });

  it("rejeita fuso horário inválido", () => {
    const result = updateBusinessHoursSchema.safeParse({
      ...VALID_HOURS,
      timezone: "Nao/Existe",
    });
    expect(result.success).toBe(false);
  });

  it("aceita fusos IANA reais, incluindo um que observa horário de verão", () => {
    for (const tz of ["America/Sao_Paulo", "America/New_York", "UTC"]) {
      expect(
        updateBusinessHoursSchema.safeParse({ ...VALID_HOURS, timezone: tz })
          .success,
        tz,
      ).toBe(true);
    }
  });
});

describe("createCalendarExceptionSchema", () => {
  const base = {
    date: "2026-11-20",
    kind: "CLOSED" as const,
    reason: "Feriado municipal — ponte",
  };

  it("aceita CLOSED sem start/end", () => {
    expect(createCalendarExceptionSchema.safeParse(base).success).toBe(true);
  });

  it("rejeita data com formato inválido", () => {
    for (const bad of ["20-11-2026", "2026/11/20", "2026-11-2", ""]) {
      expect(
        createCalendarExceptionSchema.safeParse({ ...base, date: bad }).success,
        bad,
      ).toBe(false);
    }
  });

  it("rejeita data que não existe no calendário (31/02, 30/02)", () => {
    for (const bad of ["2026-02-30", "2026-02-31", "2026-04-31"]) {
      expect(
        createCalendarExceptionSchema.safeParse({ ...base, date: bad }).success,
        bad,
      ).toBe(false);
    }
  });

  it("aceita 29/02 num ano bissexto e rejeita num ano comum", () => {
    expect(
      createCalendarExceptionSchema.safeParse({ ...base, date: "2028-02-29" })
        .success,
    ).toBe(true); // 2028 é bissexto
    expect(
      createCalendarExceptionSchema.safeParse({ ...base, date: "2026-02-29" })
        .success,
    ).toBe(false); // 2026 não é
  });

  it("OPEN exige start e end", () => {
    const result = createCalendarExceptionSchema.safeParse({
      ...base,
      kind: "OPEN",
    });
    expect(result.success).toBe(false);
  });

  it("OPEN com start < end: aceito", () => {
    const result = createCalendarExceptionSchema.safeParse({
      ...base,
      kind: "OPEN",
      start: "09:00",
      end: "13:00",
    });
    expect(result.success).toBe(true);
  });

  it("OPEN com start >= end: rejeitado", () => {
    expect(
      createCalendarExceptionSchema.safeParse({
        ...base,
        kind: "OPEN",
        start: "13:00",
        end: "09:00",
      }).success,
    ).toBe(false);
    expect(
      createCalendarExceptionSchema.safeParse({
        ...base,
        kind: "OPEN",
        start: "09:00",
        end: "09:00",
      }).success,
    ).toBe(false);
  });

  it("motivo curto: rejeitado", () => {
    expect(
      createCalendarExceptionSchema.safeParse({ ...base, reason: "pq" })
        .success,
    ).toBe(false);
  });

  it("motivo vazio ou só espaços: rejeitado", () => {
    expect(
      createCalendarExceptionSchema.safeParse({ ...base, reason: "   " })
        .success,
    ).toBe(false);
  });
});
