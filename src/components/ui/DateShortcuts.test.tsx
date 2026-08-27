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
    vi.setSystemTime(new Date(2026, 7, 18, 15, 0)); // 18/ago/2026 15:00 local
    const onPick = vi.fn();
    render(<DateShortcuts presets={TASK_DATE_PRESETS} onPick={onPick} />);

    fireEvent.click(screen.getByRole("button", { name: "Hoje" }));
    expect(onPick).toHaveBeenCalledWith("2026-08-18");
  });

  it("3. 'Amanhã' soma 1 dia", () => {
    vi.setSystemTime(new Date(2026, 7, 18));
    const onPick = vi.fn();
    render(<DateShortcuts presets={TASK_DATE_PRESETS} onPick={onPick} />);

    fireEvent.click(screen.getByRole("button", { name: "Amanhã" }));
    expect(onPick).toHaveBeenCalledWith("2026-08-19");
  });

  it("4. '15 dias' atravessa virada de mês corretamente", () => {
    vi.setSystemTime(new Date(2026, 7, 25)); // 25/ago + 15 = 9/set
    const onPick = vi.fn();
    render(<DateShortcuts presets={TASK_DATE_PRESETS} onPick={onPick} />);

    fireEvent.click(screen.getByRole("button", { name: "15 dias" }));
    expect(onPick).toHaveBeenCalledWith("2026-09-09");
  });

  it("5. atravessa virada de ANO corretamente", () => {
    vi.setSystemTime(new Date(2026, 11, 28)); // 28/dez + 7 = 4/jan/2027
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
    vi.setSystemTime(new Date(2026, 0, 31)); // 31/jan/2026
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
