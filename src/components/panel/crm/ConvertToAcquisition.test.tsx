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

  it("não pré-seleciona NENHUM pacote — nem o primeiro da lista nem o de WhatsApp IA", async () => {
    respond();
    render(
      <ConvertToAcquisition dealId="d-1" hasClient onConverted={vi.fn()} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Converter em Aquisição Digital/ }),
    );

    const select = (await screen.findByRole("combobox")) as HTMLSelectElement;
    await screen.findByRole("option", { name: /CRM \+ IA WhatsApp/ });
    expect(select.value).toBe("");
    // Só pacotes com preço (+ a opção vazia).
    expect(screen.getAllByRole("option")).toHaveLength(3);
    expect(screen.queryByText(/Sob consulta/)).not.toBeInTheDocument();
    // Sem escolha, não dá para converter.
    expect(screen.getByRole("button", { name: "Converter" })).toBeDisabled();
  });

  it("a ordem da lista não muda a seleção: continua vazia em qualquer ordem", async () => {
    respond([...PACKAGES].reverse());
    render(
      <ConvertToAcquisition dealId="d-1" hasClient onConverted={vi.fn()} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Converter em Aquisição Digital/ }),
    );

    const select = (await screen.findByRole("combobox")) as HTMLSelectElement;
    await screen.findByRole("option", { name: /Pacote digital/ });
    expect(select.value).toBe("");
    expect(screen.getByRole("button", { name: "Converter" })).toBeDisabled();
  });

  it("converte exatamente o pacote que o usuário escolheu (outro de WhatsApp IA não entra por acidente)", async () => {
    respond();
    const onConverted = vi.fn();
    render(
      <ConvertToAcquisition dealId="d-1" hasClient onConverted={onConverted} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Converter em Aquisição Digital/ }),
    );
    const select = (await screen.findByRole("combobox")) as HTMLSelectElement;
    await screen.findByRole("option", { name: /CRM \+ IA WhatsApp/ });

    fireEvent.change(select, { target: { value: "p-2" } });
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

  it("pacote que ficou indisponível: mostra o erro, recarrega a lista e LIMPA a escolha", async () => {
    let listed = 0;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/painel/site-packages")) {
        listed += 1;
        // 2ª leitura (depois do erro): o p-2 foi desativado.
        const rows =
          listed === 1 ? PACKAGES : PACKAGES.filter((p) => p.id !== "p-2");
        return { ok: true, json: async () => ({ sitePackages: rows }) };
      }
      if (init?.method === "POST") {
        return {
          ok: false,
          json: async () => ({ error: "Pacote não encontrado." }),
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
    const select = (await screen.findByRole("combobox")) as HTMLSelectElement;
    await screen.findByRole("option", { name: /CRM \+ IA WhatsApp/ });
    fireEvent.change(select, { target: { value: "p-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Converter" }));

    expect(
      await screen.findByText("Pacote não encontrado."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole("option", { name: /CRM \+ IA WhatsApp/ }),
      ).not.toBeInTheDocument(),
    );
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("");
    expect(screen.getByRole("button", { name: "Converter" })).toBeDisabled();
    expect(onConverted).not.toHaveBeenCalled();
  });
});
