import { describe, expect, it } from "vitest";
import { canModifyNote, isWithinBusinessHours } from "./repository";
import type { WaBusinessDay, WaInboxSettings } from "../types";

function makeSettings(
  overrides: Partial<WaInboxSettings> = {},
): WaInboxSettings {
  return {
    space: "marketing",
    departments: ["comercial", "suporte", "financeiro"],
    autoAssign: true,
    awayEnabled: false,
    awayMessage: "fora do horário",
    timezone: "America/Sao_Paulo",
    firstResponseSlaMinutes: 30,
    resolutionSlaMinutes: 1440,
    businessHours: [
      { weekday: 0, enabled: false, start: "09:00", end: "18:00" },
      { weekday: 1, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 2, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 3, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 4, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 5, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 6, enabled: false, start: "09:00", end: "12:00" },
    ],
    ...overrides,
  };
}

describe("canModifyNote — autor ou admin, tenant/space nunca fazem parte da checagem em si (isso é responsabilidade do where da query)", () => {
  it("autor da nota pode modificar mesmo sem ser admin", () => {
    expect(
      canModifyNote(
        { authorId: "user-1" },
        { id: "user-1", role: "colaborador" },
      ),
    ).toBe(true);
  });

  it("admin pode modificar nota de outro autor", () => {
    expect(
      canModifyNote({ authorId: "user-1" }, { id: "user-2", role: "admin" }),
    ).toBe(true);
  });

  it("nem autor nem admin — não pode modificar", () => {
    expect(
      canModifyNote(
        { authorId: "user-1" },
        { id: "user-2", role: "colaborador" },
      ),
    ).toBe(false);
  });

  it("nota sem authorId (undefined/null) — só admin pode modificar", () => {
    expect(
      canModifyNote(
        { authorId: undefined },
        { id: "user-1", role: "colaborador" },
      ),
    ).toBe(false);
    expect(
      canModifyNote({ authorId: null }, { id: "user-1", role: "admin" }),
    ).toBe(true);
  });
});

describe("isWithinBusinessHours", () => {
  it("dentro do horário num dia útil normal", () => {
    // 2026-08-04 é uma terça-feira. 14:00 America/Sao_Paulo = 17:00 UTC.
    const settings = makeSettings();
    const date = new Date("2026-08-04T17:00:00.000Z");
    expect(isWithinBusinessHours(settings, date)).toBe(true);
  });

  it("fora do horário num dia útil (antes de abrir)", () => {
    // 07:00 America/Sao_Paulo = 10:00 UTC — antes das 09:00.
    const settings = makeSettings();
    const date = new Date("2026-08-04T10:00:00.000Z");
    expect(isWithinBusinessHours(settings, date)).toBe(false);
  });

  it("fim de semana desabilitado — false mesmo dentro do intervalo de horário", () => {
    // 2026-08-01 é sábado (weekday=6), desabilitado nos defaults.
    const settings = makeSettings();
    const date = new Date("2026-08-01T14:00:00.000Z"); // 11:00 em SP
    expect(isWithinBusinessHours(settings, date)).toBe(false);
  });

  it("respeita timezone diferente — mesmo instante UTC, resultado diferente por fuso", () => {
    const businessHours: WaBusinessDay[] = [
      { weekday: 0, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 1, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 2, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 3, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 4, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 5, enabled: true, start: "09:00", end: "18:00" },
      { weekday: 6, enabled: true, start: "09:00", end: "18:00" },
    ];
    // 2026-08-04T21:30:00Z — 18:30 em São Paulo (UTC-3, fora do horário) mas
    // 16:30 em Rio Branco (UTC-5, ainda dentro do horário).
    const date = new Date("2026-08-04T21:30:00.000Z");
    expect(
      isWithinBusinessHours(
        makeSettings({ timezone: "America/Sao_Paulo", businessHours }),
        date,
      ),
    ).toBe(false);
    expect(
      isWithinBusinessHours(
        makeSettings({ timezone: "America/Rio_Branco", businessHours }),
        date,
      ),
    ).toBe(true);
  });

  it("intervalo que atravessa a meia-noite (22:00–02:00) — dentro antes da meia-noite", () => {
    const businessHours: WaBusinessDay[] = Array.from(
      { length: 7 },
      (_, weekday) => ({
        weekday,
        enabled: true,
        start: "22:00",
        end: "02:00",
      }),
    );
    const settings = makeSettings({ businessHours });
    // 23:00 em SP = 02:00 UTC do dia seguinte.
    const date = new Date("2026-08-05T02:00:00.000Z");
    expect(isWithinBusinessHours(settings, date)).toBe(true);
  });

  it("intervalo que atravessa a meia-noite — dentro depois da meia-noite", () => {
    const businessHours: WaBusinessDay[] = Array.from(
      { length: 7 },
      (_, weekday) => ({
        weekday,
        enabled: true,
        start: "22:00",
        end: "02:00",
      }),
    );
    const settings = makeSettings({ businessHours });
    // 01:00 em SP = 04:00 UTC.
    const date = new Date("2026-08-05T04:00:00.000Z");
    expect(isWithinBusinessHours(settings, date)).toBe(true);
  });

  it("intervalo que atravessa a meia-noite — fora, no meio do dia", () => {
    const businessHours: WaBusinessDay[] = Array.from(
      { length: 7 },
      (_, weekday) => ({
        weekday,
        enabled: true,
        start: "22:00",
        end: "02:00",
      }),
    );
    const settings = makeSettings({ businessHours });
    // 14:00 em SP = 17:00 UTC — fora da janela 22h-02h.
    const date = new Date("2026-08-04T17:00:00.000Z");
    expect(isWithinBusinessHours(settings, date)).toBe(false);
  });

  it("dia desabilitado (enabled: false) é sempre false, mesmo dentro do horário", () => {
    const settings = makeSettings({
      businessHours: [
        { weekday: 0, enabled: false, start: "00:00", end: "23:59" },
        { weekday: 1, enabled: false, start: "00:00", end: "23:59" },
        { weekday: 2, enabled: false, start: "00:00", end: "23:59" },
        { weekday: 3, enabled: false, start: "00:00", end: "23:59" },
        { weekday: 4, enabled: false, start: "00:00", end: "23:59" },
        { weekday: 5, enabled: false, start: "00:00", end: "23:59" },
        { weekday: 6, enabled: false, start: "00:00", end: "23:59" },
      ],
    });
    expect(
      isWithinBusinessHours(settings, new Date("2026-08-04T17:00:00.000Z")),
    ).toBe(false);
  });

  it("continua funcionando com uma data bem no futuro (sem regra dependente do ano)", () => {
    const settings = makeSettings();
    const date = new Date("2031-03-04T17:00:00.000Z"); // terça-feira, 14:00 em SP
    expect(isWithinBusinessHours(settings, date)).toBe(true);
  });
});
