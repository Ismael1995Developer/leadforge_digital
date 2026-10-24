// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import { PagamentoDialog } from "./PagamentoDialog";
import { toDateInputValue } from "@backend/lib/shared/dates";
import type { InvoiceDTO } from "@backend/lib/financeiro/types";

let fetchMock: ReturnType<typeof vi.fn>;

function invoice(over: Partial<InvoiceDTO> = {}): InvoiceDTO {
  return {
    id: "inv-1",
    description: "valor Kelly",
    amount: 1092.27,
    status: "PENDING",
    paidAmount: null,
    paymentMethod: null,
    partial: false,
    remainingAmount: 1092.27,
    ...over,
  } as InvoiceDTO;
}

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ invoice: invoice({ status: "PAID" }) }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PagamentoDialog", () => {
  it("abre com data de hoje e o saldo como valor", () => {
    render(
      <PagamentoDialog
        invoice={invoice()}
        onClose={vi.fn()}
        onDone={vi.fn()}
      />,
    );
    expect(screen.getByLabelText(/Data do pagamento/)).toHaveValue(
      toDateInputValue(new Date()),
    );
    expect(screen.getByLabelText(/Valor pago/)).toHaveValue("1.092,27");
  });

  it("parcial: avisa o saldo e envia data, valor e forma", async () => {
    const onDone = vi.fn();
    render(
      <PagamentoDialog invoice={invoice()} onClose={vi.fn()} onDone={onDone} />,
    );
    fireEvent.change(screen.getByLabelText(/Valor pago/), {
      target: { value: "50000" },
    });
    fireEvent.change(screen.getByLabelText(/Forma de pagamento/), {
      target: { value: "pix" },
    });
    expect(screen.getByText(/Pagamento parcial/)).toHaveTextContent("592,27");

    fireEvent.click(
      screen.getByRole("button", { name: /Registrar pagamento/ }),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalled());

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/painel/financeiro/inv-1/pagar");
    expect(JSON.parse(init.body)).toEqual({
      paidAt: toDateInputValue(new Date()),
      paidAmount: 500,
      paymentMethod: "pix",
      expectedPaidAmount: 0,
    });
  });

  it("mostra o erro do servidor em vez de fechar", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: "Esta fatura foi cancelada." }),
    });
    const onDone = vi.fn();
    render(
      <PagamentoDialog invoice={invoice()} onClose={vi.fn()} onDone={onDone} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Registrar pagamento/ }),
    );
    expect(
      await screen.findByText("Esta fatura foi cancelada."),
    ).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});
