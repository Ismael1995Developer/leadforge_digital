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
import { SaldoIaCliente } from "./SaldoIaCliente";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const view = (available: boolean, balanceCents: number) => ({
  available,
  minCents: 1000,
  maxCents: 500000,
  wallet: { balanceCents, entries: [] },
  terms: { version: "v1", accepted: true },
});

describe("SaldoIaCliente", () => {
  it("não aparece sem IA no plano e sem saldo", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(view(false, 0)));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<SaldoIaCliente productKey="erp_juridico" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("recusa valor abaixo de R$ 10 e abre o pedido de recarga com Idempotency-Key", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(view(true, 0)))
      .mockResolvedValueOnce(
        json({ created: true, order: { id: "pedido-ia-1" } }, 201),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(<SaldoIaCliente productKey="erp_juridico" />);

    const input = await screen.findByLabelText(/Valor da recarga/);
    const button = screen.getByRole("button", { name: "Recarregar" });
    fireEvent.change(input, { target: { value: "9,99" } });
    expect(button).toBeDisabled();
    fireEvent.change(input, { target: { value: "25,50" } });
    expect(button).toBeEnabled();
    fireEvent.click(button);

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("/flow/servico/pedido-ia-1"),
    );
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe("/api/saas/ia/recarga");
    expect(JSON.parse(init.body)).toEqual({
      productKey: "erp_juridico",
      amountCents: 2550,
    });
    expect(init.headers["Idempotency-Key"]).toMatch(/^[0-9a-z]{20,}$/);
  });

  it("sem aceite mostra os termos; aceitar registra e recarrega o cartão", async () => {
    const pending = {
      ...view(true, 0),
      terms: { version: "v1", accepted: false },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(pending))
      .mockResolvedValueOnce(json({ version: "v1", accepted: true }))
      .mockResolvedValueOnce(json(view(true, 0)));
    vi.stubGlobal("fetch", fetchMock);
    render(<SaldoIaCliente productKey="leadforge_flow" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Aceitar os termos de IA" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Aceitar os termos de IA" }),
      ).not.toBeInTheDocument(),
    );
    expect(fetchMock.mock.calls[1]![0]).toBe("/api/saas/ia/termos");
    expect(fetchMock.mock.calls[1]![1].method).toBe("POST");
  });
});
