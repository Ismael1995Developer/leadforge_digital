// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { InvoiceForm } from "./InvoiceForm";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 1, 12, 0, 0));
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) })),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("InvoiceForm — padrões de um lançamento novo", () => {
  it("aba de Gastos Variáveis: saída, categoria da aba, paga hoje", () => {
    render(
      <InvoiceForm
        defaultType="PAYABLE"
        defaultCategory="Gasolina"
        defaultStatus="PAID"
        categories={["Alimentação", "Gasolina"]}
        showClientField={false}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Tipo")).toHaveValue("PAYABLE");
    expect(screen.getByLabelText("Categoria")).toHaveValue("Gasolina");
    expect(screen.getByLabelText("Status")).toHaveValue("PAID");
    expect(screen.getByLabelText(/^Vencimento/)).toHaveValue("2026-11-01");
    // Pago: o bloco de pagamento aparece, com a data de hoje.
    expect(screen.getByLabelText("Data do pagamento")).toHaveValue(
      "2026-11-01",
    );
    expect(screen.getByLabelText(/Forma de pagamento/)).toBeInTheDocument();
  });

  it("sem as props novas, segue o padrão de sempre", () => {
    render(
      <InvoiceForm
        categories={["Alimentação"]}
        showClientField={false}
        onSuccess={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Tipo")).toHaveValue("RECEIVABLE");
    expect(screen.getByLabelText("Categoria")).toHaveValue("");
    expect(screen.getByLabelText("Status")).toHaveValue("PENDING");
    expect(screen.getByLabelText(/^Vencimento/)).toHaveValue("");
  });
});
