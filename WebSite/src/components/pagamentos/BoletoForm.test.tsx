// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BoletoForm } from "./BoletoForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BoletoForm", () => {
  it("preenche o endereço pelo CEP e envia a UF em sigla", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe("/api/public/cep/95010000");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: "ok",
          address: {
            address: "Rua Sinimbu",
            neighborhood: "Centro",
            city: "Caxias do Sul",
            state: "RS",
          },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    const onSubmit = vi.fn(async () => {});

    render(
      <BoletoForm
        payerEmail="pagador@exemplo.com"
        payerName="Maria Souza"
        payerDocType="CNPJ"
        payerDocNumber="12345678000199"
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByRole("combobox", { name: "UF" })).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("00000-000"), {
      target: { value: "95010000" },
    });

    expect(
      await screen.findByDisplayValue("Caxias do Sul"),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue("Rua Sinimbu")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "UF" })).toHaveValue("RS");

    fireEvent.change(screen.getByLabelText("Número"), {
      target: { value: "100" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Gerar boleto" }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "pagador@exemplo.com",
        firstName: "Maria",
        lastName: "Souza",
        address: expect.objectContaining({
          zipCode: "95010000",
          streetName: "Rua Sinimbu",
          streetNumber: "100",
          city: "Caxias do Sul",
          state: "RS",
        }),
      }),
    );
  });
});
