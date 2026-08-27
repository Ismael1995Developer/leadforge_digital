// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { createRef } from "react";
import {
  DateShortcuts,
  TASK_DATE_PRESETS,
  PROJECT_DURATION_PRESETS,
} from "./DateShortcuts";

const ORIGINAL_TZ = process.env.TZ;

/** Meio-dia em America/Sao_Paulo (UTC-3) pro `year/month/day` dado, como
 *  instante UTC explícito — mesma técnica de `spInstant` em
 *  activity-monitor.integration.test.ts. Nunca usar `new Date(y, m, d)`
 *  (meia-noite LOCAL) como "hoje" de um teste: o CI não roda em
 *  America/Sao_Paulo (GitHub Actions = UTC), e meia-noite local vira o dia
 *  ANTERIOR em SP sempre que o fuso do processo está à frente de SP — foi
 *  exatamente isso que quebrou os testes 3/4/5 no CI (passavam só no
 *  sandbox de dev, que por coincidência já roda em America/Sao_Paulo).
 *  `month` é 1-indexado (janeiro = 1), ao contrário do construtor nativo. */
function spNoon(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 15, 0, 0));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  // `process.env.TZ = undefined` viraria a STRING "undefined" (process.env
  // só guarda string), corrompendo o fuso pros testes seguintes — precisa
  // apagar a chave de verdade quando não havia TZ configurada originalmente.
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

describe("DateShortcuts — presets de Tarefa (Hoje/Amanhã/3/5/7/15 dias)", () => {
  it("1. renderiza os 6 presets + Personalizado, nesta ordem/rótulo exato", () => {
    render(<DateShortcuts presets={TASK_DATE_PRESETS} onPick={vi.fn()} />);
    const labels = [
      "Hoje",
      "Amanhã",
      "3 dias",
      "5 dias",
      "7 dias",
      "15 dias",
      "Personalizado",
    ];
    for (const label of labels) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
  });

  it("2. 'Hoje' chama onPick com a data de hoje (YYYY-MM-DD)", () => {
    vi.setSystemTime(spNoon(2026, 8, 18));
    const onPick = vi.fn();
    render(<DateShortcuts presets={TASK_DATE_PRESETS} onPick={onPick} />);

    fireEvent.click(screen.getByRole("button", { name: "Hoje" }));
    expect(onPick).toHaveBeenCalledWith("2026-08-18");
  });

  it("3. 'Amanhã' soma 1 dia", () => {
    vi.setSystemTime(spNoon(2026, 8, 18));
    const onPick = vi.fn();
    render(<DateShortcuts presets={TASK_DATE_PRESETS} onPick={onPick} />);

    fireEvent.click(screen.getByRole("button", { name: "Amanhã" }));
    expect(onPick).toHaveBeenCalledWith("2026-08-19");
  });

  it("4. '15 dias' atravessa virada de mês corretamente", () => {
    vi.setSystemTime(spNoon(2026, 8, 25)); // 25/ago + 15 = 9/set
    const onPick = vi.fn();
    render(<DateShortcuts presets={TASK_DATE_PRESETS} onPick={onPick} />);

    fireEvent.click(screen.getByRole("button", { name: "15 dias" }));
    expect(onPick).toHaveBeenCalledWith("2026-09-09");
  });

  it("5. atravessa virada de ANO corretamente", () => {
    vi.setSystemTime(spNoon(2026, 12, 28)); // 28/dez + 7 = 4/jan/2027
    const onPick = vi.fn();
    render(<DateShortcuts presets={TASK_DATE_PRESETS} onPick={onPick} />);

    fireEvent.click(screen.getByRole("button", { name: "7 dias" }));
    expect(onPick).toHaveBeenCalledWith("2027-01-04");
  });

  it("6. 'Personalizado' foca o input associado, sem chamar onPick", () => {
    const onPick = vi.fn();
    const inputRef = createRef<HTMLInputElement>();
    render(
      <div>
        <input ref={inputRef} type="date" aria-label="Prazo" />
        <DateShortcuts
          presets={TASK_DATE_PRESETS}
          onPick={onPick}
          customInputRef={inputRef}
        />
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Personalizado" }));
    expect(inputRef.current).toHaveFocus();
    expect(onPick).not.toHaveBeenCalled();
  });

  it("7. 'Personalizado' sem customInputRef não quebra (no-op)", () => {
    render(<DateShortcuts presets={TASK_DATE_PRESETS} onPick={vi.fn()} />);
    expect(() =>
      fireEvent.click(screen.getByRole("button", { name: "Personalizado" })),
    ).not.toThrow();
  });

  it("8. 'Hoje' resolve o calendário de America/Sao_Paulo mesmo com o processo rodando noutro fuso", () => {
    // 2026-08-18T02:30:00Z: em Pacific/Kiritimati (UTC+14) já é 18/ago tarde,
    // mas em America/Sao_Paulo (UTC-3) ainda é 17/ago 23:30 — datas
    // diferentes conforme o fuso. O processo roda em Kiritimati; o
    // componente precisa mesmo assim resolver "hoje" pelo fuso da operação.
    process.env.TZ = "Pacific/Kiritimati";
    vi.setSystemTime(new Date("2026-08-18T02:30:00.000Z"));

    const onPick = vi.fn();
    render(<DateShortcuts presets={TASK_DATE_PRESETS} onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: "Hoje" }));

    expect(onPick).toHaveBeenCalledWith("2026-08-17"); // dia em SP, não em Kiritimati
  });
});

describe("DateShortcuts — presets de Projeto (7/15 dias, 1/2 meses)", () => {
  it("1. '1 mês' soma via addCalendarMonths, clampando overflow (31/jan + 1 mês = 28/fev)", () => {
    vi.setSystemTime(spNoon(2026, 1, 31));
    const onPick = vi.fn();
    render(
      <DateShortcuts presets={PROJECT_DURATION_PRESETS} onPick={onPick} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "1 mês" }));
    expect(onPick).toHaveBeenCalledWith("2026-02-28"); // 2026 não é bissexto
  });

  it("2. '2 meses' funciona corretamente com baseDate explícita (data de início do projeto)", () => {
    const onPick = vi.fn();
    render(
      <DateShortcuts
        presets={PROJECT_DURATION_PRESETS}
        baseDate={new Date(2026, 9, 15)} // 15/out
        onPick={onPick}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "2 meses" }));
    expect(onPick).toHaveBeenCalledWith("2026-12-15");
  });
});
