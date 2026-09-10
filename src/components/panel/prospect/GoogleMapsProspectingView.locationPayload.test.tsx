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
import { GoogleMapsProspectingView } from "./GoogleMapsProspectingView";

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn((url: string) => {
    if (
      url === "/api/painel/prospect/scrape-jobs" ||
      url.startsWith("/api/painel/prospect/scrape-jobs?")
    ) {
      return Promise.resolve({ ok: true, json: async () => ({ jobs: [] }) });
    }
    if (
      url ===
      "https://servicodados.ibge.gov.br/api/v1/localidades/estados/RS/municipios"
    ) {
      return Promise.resolve({
        ok: true,
        json: async () => [{ id: 1, nome: "Caxias do Sul" }],
      });
    }
    return Promise.resolve({ ok: true, json: async () => ({}) });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GoogleMapsProspectingView — payload de criação do job com Estado/Cidade", () => {
  it("busca via seletor envia city + state (maiúscula) no corpo do POST", async () => {
    render(<GoogleMapsProspectingView />);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/prospect/scrape-jobs",
      ),
    );

    fireEvent.change(screen.getByLabelText("Palavra-chave"), {
      target: { value: "pizzaria" },
    });
    fireEvent.change(screen.getByLabelText("Estado"), {
      target: { value: "RS" },
    });
    await waitFor(() => expect(screen.getByLabelText("Cidade")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Cidade"), {
      target: { value: "Caxias do Sul" },
    });

    fireEvent.click(screen.getByText("Buscar"));

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        (call) => call[1]?.method === "POST",
      );
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall![1].body as string);
      expect(body.city).toBe("Caxias do Sul");
      expect(body.state).toBe("RS");
      expect(body.keyword).toBe("pizzaria");
    });
  });

  it("busca em modo manual envia city livre e state null (compatibilidade com fluxo antigo)", async () => {
    render(<GoogleMapsProspectingView />);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/prospect/scrape-jobs",
      ),
    );

    fireEvent.change(screen.getByLabelText("Palavra-chave"), {
      target: { value: "pizzaria" },
    });
    fireEvent.click(
      screen.getByText(
        "Digitar localização manualmente (fora do Brasil ou região especial)",
      ),
    );
    fireEvent.change(screen.getByLabelText("Localização"), {
      target: { value: "Miami, FL" },
    });

    fireEvent.click(screen.getByText("Buscar"));

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        (call) => call[1]?.method === "POST",
      );
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall![1].body as string);
      expect(body.city).toBe("Miami, FL");
      expect(body.state).toBeNull();
    });
  });
});
