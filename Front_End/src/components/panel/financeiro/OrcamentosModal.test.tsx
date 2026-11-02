// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { OrcamentosModal } from "./OrcamentosModal";

const BUDGETS = [
  {
    category: "Alimentação",
    amount: 800,
    source: { year: 2026, month: 9 },
    inherited: true,
  },
  {
    category: "Gasolina",
    amount: 300,
    source: { year: 2026, month: 11 },
    inherited: false,
  },
  { category: "Lazer", amount: null, source: null, inherited: false },
  {
    category: "Lanches",
    amount: null,
    source: { year: 2026, month: 10 },
    inherited: true,
  },
  {
    category: "Marketplace / Compras",
    amount: null,
    source: null,
    inherited: false,
  },
];

function respond(body: unknown, ok = true) {
  return Promise.resolve({ ok, json: async () => body });
}

function mockApi() {
  const fetchMock = vi.fn((_url: string, init?: RequestInit) =>
    init?.method === "PUT"
      ? respond({ budgets: [] })
      : respond({ year: 2026, month: 11, budgets: BUDGETS }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OrcamentosModal", () => {
  it("busca o mês pedido e mostra de onde vem o valor herdado", async () => {
    const fetchMock = mockApi();
    render(
      <OrcamentosModal
        year={2026}
        month={11}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    expect(await screen.findByText("Herdado de 09/2026")).toBeInTheDocument();
    expect(screen.getByText("Sem orçamento desde 10/2026")).toBeInTheDocument();
    expect(screen.getByLabelText("Alimentação / Mercado")).toHaveValue(
      "800,00",
    );
    expect(screen.getByLabelText("Lazer")).toHaveValue("");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/financeiro/orcamentos?month=11&year=2026",
    );
  });

  it("envia só as linhas alteradas; campo vazio vira sem orçamento", async () => {
    const fetchMock = mockApi();
    const onSaved = vi.fn();
    render(
      <OrcamentosModal
        year={2026}
        month={11}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );

    fireEvent.change(await screen.findByLabelText("Lazer"), {
      target: { value: "25000" },
    });
    fireEvent.change(screen.getByLabelText("Gasolina"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({
      year: 2026,
      month: 11,
      items: [
        { category: "Gasolina", amount: null },
        { category: "Lazer", amount: 250 },
      ],
    });
  });

  it("salvar sem mexer não grava nada (não fixa o valor herdado no mês)", async () => {
    const fetchMock = mockApi();
    const onClose = vi.fn();
    render(
      <OrcamentosModal
        year={2026}
        month={11}
        onClose={onClose}
        onSaved={vi.fn()}
      />,
    );

    await screen.findByText("Herdado de 09/2026");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(onClose).toHaveBeenCalled();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === "PUT"),
    ).toBe(false);
  });
});
