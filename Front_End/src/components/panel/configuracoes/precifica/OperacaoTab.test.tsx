// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";

import { OperacaoTab } from "./OperacaoTab";

const settings = {
  ticketOpenExposureLimitCents: 200000,
  ticketTriageSlaHours: 24,
  ticketTriagePresetHours: [4, 8, 24, 48],
  ticketEstimatePresetMinutes: [30, 60, 120],
  planningDefaultMinutes: 240,
  planningMaxMinutes: 2400,
  taskEstimateMaxMinutes: 2400,
  planningPresetMinutes: [120, 240],
  betaReserveDefaultMinutes: 240,
  betaReservePresetMinutes: [120, 240],
  warrantyDefaultDays: 30,
  warrantyPresetDays: [30, 60, 90],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OperacaoTab — só Hora de Projeto e Hora de Chamado", () => {
  it("não exibe nem consulta o valor/hora legado do espaço", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/painel/precifica/settings") {
        return new Response(JSON.stringify({ settings }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          monthlyDraft: false,
          projectHourlyRateCents: 3000,
          ticketHourlyRateCents: 9900,
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<OperacaoTab />);

    expect(await screen.findByLabelText("Hora de Projeto")).toHaveValue(
      "30,00",
    );
    expect(await screen.findByLabelText("Hora de Chamado")).toHaveValue(
      "99,00",
    );
    expect(await screen.findByLabelText(/Limite de chamados/)).toBeVisible();
    expect(screen.queryByText(/legado/i)).toBeNull();
    expect(screen.queryByLabelText(/Valor\/hora do espaço/)).toBeNull();
    expect(
      fetchMock.mock.calls.some(([u]) =>
        String(u).includes("/jornada/financeiro/faturavel"),
      ),
    ).toBe(false);
  });
});
