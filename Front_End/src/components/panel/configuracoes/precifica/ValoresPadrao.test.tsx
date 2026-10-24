// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";

import { ValoresPadrao } from "./OperacaoTab";

const API = "/api/painel/financeiro/faturamento-horas/configuracao";

function mockFetch(initial: {
  status?: number;
  projectHourlyRateCents?: number | null;
  ticketHourlyRateCents?: number | null;
}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ monthlyDraft: false, ...body }), {
        status: 200,
      });
    }
    return new Response(
      JSON.stringify({
        monthlyDraft: false,
        projectHourlyRateCents: initial.projectHourlyRateCents ?? null,
        ticketHourlyRateCents: initial.ticketHourlyRateCents ?? null,
      }),
      { status: initial.status ?? 200 },
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ValoresPadrao — Hora de Projeto × Hora de Chamado", () => {
  it("mostra os dois campos com os valores salvos em reais", async () => {
    mockFetch({ projectHourlyRateCents: 15000, ticketHourlyRateCents: 20000 });
    render(<ValoresPadrao />);

    expect(await screen.findByLabelText("Hora de Projeto")).toHaveValue(
      "150,00",
    );
    expect(screen.getByLabelText("Hora de Chamado")).toHaveValue("200,00");
    expect(
      screen.getByText(
        "Valor padrão usado quando não houver taxa mais específica.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Valor padrão sugerido/congelado na triagem do chamado.",
      ),
    ).toBeInTheDocument();
  });

  it("salva em centavos inteiros (pt-BR com milhar) e vazio vira null", async () => {
    const fetchMock = mockFetch({});
    render(<ValoresPadrao />);

    fireEvent.change(await screen.findByLabelText("Hora de Projeto"), {
      target: { value: "1.234,56" },
    });
    fireEvent.change(screen.getByLabelText("Hora de Chamado"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByText("Salvar valores padrão"));

    await screen.findByText("Valores salvos!");
    const put = fetchMock.mock.calls.find(([, i]) => i?.method === "PUT");
    expect(put?.[0]).toBe(API);
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({
      projectHourlyRateCents: 123456,
      ticketHourlyRateCents: null,
    });
    expect(screen.getByLabelText("Hora de Projeto")).toHaveValue("1234,56");
  });

  it("150,5 vira 15050 centavos, sem erro de ponto flutuante", async () => {
    const fetchMock = mockFetch({});
    render(<ValoresPadrao />);

    fireEvent.change(await screen.findByLabelText("Hora de Chamado"), {
      target: { value: "150,5" },
    });
    fireEvent.click(screen.getByText("Salvar valores padrão"));

    await screen.findByText("Valores salvos!");
    const put = fetchMock.mock.calls.find(([, i]) => i?.method === "PUT");
    expect(JSON.parse(String(put?.[1]?.body)).ticketHourlyRateCents).toBe(
      15050,
    );
  });

  it("valor inválido não chega ao servidor", async () => {
    const fetchMock = mockFetch({});
    render(<ValoresPadrao />);

    fireEvent.change(await screen.findByLabelText("Hora de Projeto"), {
      target: { value: "-10" },
    });
    fireEvent.click(screen.getByText("Salvar valores padrão"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /maior ou igual a zero/,
    );
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === "PUT")).toBe(
      false,
    );
  });

  it("sem acesso ao Financeiro, não exibe os campos", async () => {
    mockFetch({ status: 403 });
    render(<ValoresPadrao />);

    await waitFor(() =>
      expect(
        screen.getByText(/disponível só para quem opera o Financeiro/),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByLabelText("Hora de Projeto")).toBeNull();
  });
});
