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
import { ConvertToAcquisition } from "./ConvertToAcquisition";

const fetchMock = vi.fn();

const PACKAGES = [
  {
    id: "p-1",
    name: "Pacote digital",
    category: "PACOTES_DIGITAIS",
    resolvedPrice: 300,
  },
  {
    id: "p-2",
    name: "CRM + IA WhatsApp",
    category: "WHATSAPP_IA",
    resolvedPrice: 197,
  },
  {
    id: "p-3",
    name: "Sob consulta",
    category: "WHATSAPP_IA",
    resolvedPrice: null,
  },
];

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function respond(sitePackages = PACKAGES) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).includes("/api/painel/site-packages")) {
      return { ok: true, json: async () => ({ sitePackages }) };
    }
    if (init?.method === "POST") {
      return { ok: true, json: async () => ({ conversion: {} }) };
    }
    return { ok: true, json: async () => ({}) };
  });
}

describe("ConvertToAcquisition", () => {
  it("não carrega nada até o botão ser clicado", () => {
    respond();
    render(
      <ConvertToAcquisition dealId="d-1" hasClient onConverted={vi.fn()} />,
    );
    expect(
      screen.getByRole("button", { name: /Converter em Aquisição Digital/ }),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("oferece só pacotes com preço e já seleciona o de CRM + IA do WhatsApp", async () => {
    respond();
    render(
      <ConvertToAcquisition dealId="d-1" hasClient onConverted={vi.fn()} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Converter em Aquisição Digital/ }),
    );

    const select = (await screen.findByRole("combobox")) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("p-2"));
    expect(screen.queryByText(/Sob consulta/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("converte enviando só o pacote (o preço é do servidor) e avisa quem chamou", async () => {
    respond();
    const onConverted = vi.fn();
    render(
      <ConvertToAcquisition dealId="d-1" hasClient onConverted={onConverted} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Converter em Aquisição Digital/ }),
    );
    await screen.findByRole("combobox");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Converter" })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Converter" }));

    await waitFor(() => expect(onConverted).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(
      ([, init]) => init?.method === "POST",
    );
    expect(post?.[0]).toBe("/api/painel/crm/d-1/converter-aquisicao");
    expect(JSON.parse(post?.[1].body as string)).toEqual({
      sitePackageId: "p-2",
    });
  });

  it("sem cliente vinculado: avisa e não deixa converter", async () => {
    respond();
    render(
      <ConvertToAcquisition
        dealId="d-1"
        hasClient={false}
        onConverted={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Converter em Aquisição Digital/ }),
    );

    expect(
      await screen.findByText(/Vincule um cliente ao negócio/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Converter" })).toBeDisabled();
  });

  it("erro do servidor aparece na tela e não fecha o fluxo", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/painel/site-packages")) {
        return { ok: true, json: async () => ({ sitePackages: PACKAGES }) };
      }
      if (init?.method === "POST") {
        return {
          ok: false,
          json: async () => ({
            error: "Este negócio já está em Aquisição Digital.",
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    const onConverted = vi.fn();
    render(
      <ConvertToAcquisition dealId="d-1" hasClient onConverted={onConverted} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Converter em Aquisição Digital/ }),
    );
    await screen.findByRole("combobox");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Converter" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Converter" }));

    expect(
      await screen.findByText("Este negócio já está em Aquisição Digital."),
    ).toBeInTheDocument();
    expect(onConverted).not.toHaveBeenCalled();
  });
});
