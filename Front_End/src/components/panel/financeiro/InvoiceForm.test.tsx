// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { InvoiceDTO } from "@backend/lib/financeiro/types";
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

describe("InvoiceForm — fim da série (Feature-080)", () => {
  const serie = {
    id: "inv-1",
    type: "PAYABLE",
    description: "Curso",
    amount: 100,
    dueDate: "2026-11-10T00:00:00.000Z",
    status: "PENDING",
    recurring: true,
    recurrenceEndDate: "2027-01-31T00:00:00.000Z",
    recurrenceMaxOccurrences: 3,
  } as InvoiceDTO;

  const abrir = (onSuccess = vi.fn(), initial: InvoiceDTO = serie) => {
    render(
      <InvoiceForm
        initial={initial}
        showClientField={false}
        onSuccess={onSuccess}
        onCancel={vi.fn()}
      />,
    );
    return onSuccess;
  };
  const enviado = () =>
    JSON.parse(vi.mocked(fetch).mock.calls[0]![1]!.body as string);
  const salvar = () =>
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

  it("só aparece em cobrança recorrente", () => {
    abrir(vi.fn(), { ...serie, recurring: false });
    expect(screen.queryByLabelText("Fim da série")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Cobrança recorrente"));
    expect(screen.getByLabelText("Fim da série")).toBeInTheDocument();
  });

  it("série do ciclo de vida não mostra o fim", () => {
    abrir(vi.fn(), { ...serie, recurrenceManagedBy: "CUSTOMER_LIFECYCLE" });
    expect(screen.queryByLabelText("Fim da série")).not.toBeInTheDocument();
  });

  it("abre com as parcelas gravadas e envia só as parcelas", async () => {
    abrir();
    const campo = screen.getByLabelText("Parcelas, contando a primeira");
    expect(campo).toHaveValue(3);
    fireEvent.change(campo, { target: { value: "5" } });
    salvar();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(enviado().recurrenceMaxOccurrences).toBe(5);
    expect(enviado()).not.toHaveProperty("recurrenceEndDate");
  });

  it("'Sem fim' na edição manda null para tirar o fim", async () => {
    abrir();
    fireEvent.change(screen.getByLabelText("Fim da série"), {
      target: { value: "" },
    });
    salvar();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(enviado()).toMatchObject({
      recurrenceEndDate: null,
      recurrenceMaxOccurrences: null,
    });
  });

  it("data escolhida e vazia pede a data e não envia", async () => {
    abrir(vi.fn(), {
      ...serie,
      recurrenceEndDate: null,
      recurrenceMaxOccurrences: null,
    });
    fireEvent.change(screen.getByLabelText("Fim da série"), {
      target: { value: "date" },
    });
    salvar();
    expect(await screen.findByText("Informe a data final")).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("avisa quantos pendentes sobraram depois do fim antes de fechar", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ invoice: { ...serie, occurrencesAfterEnd: 2 } }),
    } as Response);
    const onSuccess = abrir();
    salvar();
    expect(
      await screen.findByText(/2 lançamentos pendentes já existiam/),
    ).toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Entendi" }));
    expect(onSuccess).toHaveBeenCalledOnce();
  });
});
