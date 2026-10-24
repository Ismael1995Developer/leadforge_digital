import { describe, expect, it } from "vitest";
import { BadRequestError } from "@backend/lib/api";
import {
  CLOSURE_AUTO_DEFAULTS,
  computeClosureDeadline,
  reminderLeadMs,
  validateClosureWindowHours,
} from "./closure-auto-config";
import type { TicketCalendar } from "./closure";

// Calendário simples: seg–sex 08:00–18:00 UTC, sem exceções.
const CAL: TicketCalendar = {
  window: {
    businessDays: [1, 2, 3, 4, 5],
    businessStart: "08:00",
    businessEnd: "18:00",
    timezone: "UTC",
  },
  exceptions: [],
};

describe("padrão = comportamento anterior", () => {
  it("ligado, 48h úteis, sem lembrete", () => {
    expect(CLOSURE_AUTO_DEFAULTS).toEqual({
      enabled: true,
      windowHours: 48,
      businessHoursOnly: true,
      reminderEnabled: false,
    });
  });
});

describe("validateClosureWindowHours", () => {
  it("aceita múltiplos de 24 entre 24 e 168", () => {
    for (const h of [24, 48, 72, 96, 120, 144, 168]) {
      expect(validateClosureWindowHours(h)).toBe(h);
    }
  });
  it("recusa fora da faixa, quebrado ou não numérico", () => {
    for (const h of [0, 12, 25, 47, 169, 192, -24, 48.5, "abc", null]) {
      expect(() => validateClosureWindowHours(h)).toThrow(BadRequestError);
    }
  });
});

describe("computeClosureDeadline", () => {
  const from = new Date("2026-10-14T13:00:00.000Z"); // quarta

  it("horas corridas: exatamente N horas depois, sem olhar o calendário", () => {
    const d = computeClosureDeadline(
      from,
      { windowHours: 72, businessHoursOnly: false },
      CAL,
    );
    expect(d?.toISOString()).toBe("2026-10-17T13:00:00.000Z"); // sábado
  });

  it("horas úteis: N dias úteis pelo calendário (pula fim de semana)", () => {
    const d = computeClosureDeadline(
      from,
      { windowHours: 48, businessHoursOnly: true },
      CAL,
    );
    expect(d).not.toBeNull();
    // quarta + 2 dias úteis = sexta, nunca sábado/domingo.
    expect(d!.getUTCDay()).toBe(5);
    const sexta = computeClosureDeadline(
      new Date("2026-10-16T13:00:00.000Z"),
      { windowHours: 48, businessHoursOnly: true },
      CAL,
    );
    expect(sexta!.getUTCDay()).toBe(2); // sexta + 2 úteis = terça
  });
});

describe("reminderLeadMs", () => {
  it("24h antes, mas nunca mais que metade da janela", () => {
    expect(reminderLeadMs(48)).toBe(24 * 3_600_000);
    expect(reminderLeadMs(72)).toBe(24 * 3_600_000);
    expect(reminderLeadMs(24)).toBe(12 * 3_600_000);
  });
});
