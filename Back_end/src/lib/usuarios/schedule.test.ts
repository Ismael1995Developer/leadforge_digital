/**
 * Testes puros de `deriveWeeklyTargetMinutesFromGrid` (Fase 9.2) — lógica de
 * derivação usada pelo backfill (scripts/backfill-workschedule-weekly-target.ts)
 * e reaproveitável pela UI. Cobre o item de teste obrigatório #12: backfill
 * não inventa carga horária quando a grade não permite derivar com segurança.
 */
import { describe, it, expect } from "vitest";
import { deriveWeeklyTargetMinutesFromGrid } from "./schedule";
import type { WorkBreak } from "./types";

describe("deriveWeeklyTargetMinutesFromGrid", () => {
  it("12. grade padrão Seg-Sex 08:00-18:00 com 1h de almoço → deriva 45h/semana (2700min)", () => {
    const breaks: WorkBreak[] = [
      { start: "12:00", end: "13:00", label: "Almoço" },
    ];
    const result = deriveWeeklyTargetMinutesFromGrid({
      workDays: [1, 2, 3, 4, 5],
      workStart: "08:00",
      workEnd: "18:00",
      breaks,
    });

    // (18:00-08:00) - 1h almoço = 9h/dia × 5 dias = 45h = 2700min.
    expect(result).toBe(2700);
  });

  it("12. sem dia de trabalho (workDays vazio) → null, não inventa", () => {
    const result = deriveWeeklyTargetMinutesFromGrid({
      workDays: [],
      workStart: "08:00",
      workEnd: "18:00",
      breaks: [],
    });
    expect(result).toBeNull();
  });

  it("12. horário invertido (fim antes do início) → null, não inventa", () => {
    const result = deriveWeeklyTargetMinutesFromGrid({
      workDays: [1, 2, 3, 4, 5],
      workStart: "18:00",
      workEnd: "08:00",
      breaks: [],
    });
    expect(result).toBeNull();
  });

  it("12. horário inválido (HH:MM malformado) → null, não inventa", () => {
    const result = deriveWeeklyTargetMinutesFromGrid({
      workDays: [1, 2, 3, 4, 5],
      workStart: "08:00",
      workEnd: "não é hora",
      breaks: [],
    });
    expect(result).toBeNull();
  });

  it("12. breaks consomem o expediente inteiro → null, não inventa (nem zero nem negativo)", () => {
    const result = deriveWeeklyTargetMinutesFromGrid({
      workDays: [1, 2, 3, 4, 5],
      workStart: "08:00",
      workEnd: "18:00",
      breaks: [{ start: "08:00", end: "18:00", label: "Tudo" }],
    });
    expect(result).toBeNull();
  });

  it("sem breaks → deriva exatamente a janela × dias, inteiro (sem float)", () => {
    const result = deriveWeeklyTargetMinutesFromGrid({
      workDays: [1, 2, 3, 4, 5, 6],
      workStart: "09:00",
      workEnd: "17:30",
      breaks: [],
    });
    // 8h30 × 6 dias = 51h = 3060min.
    expect(result).toBe(3060);
    expect(Number.isInteger(result)).toBe(true);
  });

  it("break fora da janela de trabalho não é descontado (clip no expediente)", () => {
    const result = deriveWeeklyTargetMinutesFromGrid({
      workDays: [1],
      workStart: "08:00",
      workEnd: "18:00",
      breaks: [{ start: "19:00", end: "20:00", label: "Fora" }],
    });
    // Break inteiro fora de [08:00,18:00) — não desconta nada: 10h = 600min.
    expect(result).toBe(600);
  });
});
