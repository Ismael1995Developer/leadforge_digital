// @vitest-environment jsdom
/**
 * Lista "Buscas" paginada: antes só as 50 execuções mais recentes vinham do
 * servidor e as antigas sumiam da tela sem como chegar nelas.
 */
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

function job(id: string, keyword: string) {
  return {
    id,
    keyword,
    city: "Recife",
    state: "PE",
    status: "CONCLUIDO",
    maxResults: 10,
    resultCount: 3,
    metrics: null,
    lastErrorMessage: null,
    cancelRequestedAt: null,
    createdAt: "2026-10-01T12:00:00.000Z",
    completedAt: "2026-10-01T12:01:00.000Z",
  };
}

let fetchMock: ReturnType<typeof vi.fn>;

function jobsPage(page: number) {
  return page === 1
    ? [job("j-1", "pizzaria nova")]
    : [job("j-21", "padaria antiga")];
}

beforeEach(() => {
  fetchMock = vi.fn((url: string) => {
    const match = url.match(
      /^\/api\/painel\/prospect\/scrape-jobs\?page=(\d+)$/,
    );
    if (match) {
      const page = Number(match[1]);
      return Promise.resolve({
        ok: true,
        json: async () => ({
          jobs: page <= 2 ? jobsPage(page) : [],
          total: 21,
          page,
          pageSize: 20,
        }),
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

describe("GoogleMapsProspectingView — paginação da lista Buscas", () => {
  it("mostra página 1 de 2 e a Próxima traz as buscas antigas", async () => {
    render(<GoogleMapsProspectingView />);

    expect(await screen.findByText("pizzaria nova")).toBeInTheDocument();
    expect(screen.getByText(/Página 1 de 2/)).toBeInTheDocument();
    expect(screen.getByText("Anterior")).toBeDisabled();

    fireEvent.click(screen.getByText("Próxima"));

    expect(await screen.findByText("padaria antiga")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/prospect/scrape-jobs?page=2",
    );
    expect(screen.queryByText("pizzaria nova")).not.toBeInTheDocument();
    expect(screen.getByText(/Página 2 de 2/)).toBeInTheDocument();
    expect(screen.getByText("Próxima")).toBeDisabled();

    fireEvent.click(screen.getByText("Anterior"));
    expect(await screen.findByText("pizzaria nova")).toBeInTheDocument();
  });

  it("sem segunda página, não mostra os botões", async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        json: async () =>
          url.startsWith("/api/painel/prospect/scrape-jobs?")
            ? {
                jobs: [job("j-1", "pizzaria nova")],
                total: 1,
                page: 1,
                pageSize: 20,
              }
            : {},
      }),
    );
    render(<GoogleMapsProspectingView />);

    expect(await screen.findByText("pizzaria nova")).toBeInTheDocument();
    expect(screen.queryByText("Próxima")).not.toBeInTheDocument();
  });

  it("a busca selecionada mantém os detalhes ao trocar de página", async () => {
    fetchMock.mockImplementation((url: string) => {
      const match = url.match(/scrape-jobs\?page=(\d+)$/);
      if (match) {
        const page = Number(match[1]);
        const rows =
          page === 1
            ? [
                {
                  ...job("j-1", "pizzaria nova"),
                  metrics: {
                    requested: 10,
                    discoveredCount: 12,
                    processedCount: 9,
                    validCount: 4,
                    skippedCount: 2,
                    failedCount: 2,
                    duplicateCount: 1,
                    persistedCount: 4,
                    createdCount: 3,
                    mergedCount: 1,
                    terminationReason: "END_OF_RESULTS",
                    elapsedSeconds: 42.5,
                  },
                },
              ]
            : [job("j-21", "padaria antiga")];
        return Promise.resolve({
          ok: true,
          json: async () => ({ jobs: rows, total: 21, page, pageSize: 20 }),
        });
      }
      if (url.includes("/companies")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ companies: [] }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    render(<GoogleMapsProspectingView />);

    fireEvent.click(
      (await screen.findByText("pizzaria nova")).closest("button")!,
    );
    expect(await screen.findByText("Descobertas: 12")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Próxima"));
    expect(await screen.findByText("padaria antiga")).toBeInTheDocument();
    expect(screen.getByText("Descobertas: 12")).toBeInTheDocument();
  });

  it("página que ficou vazia volta para a anterior", async () => {
    let total = 21;
    fetchMock.mockImplementation((url: string) => {
      const match = url.match(/scrape-jobs\?page=(\d+)$/);
      if (match) {
        const page = Number(match[1]);
        const rows =
          page === 1
            ? jobsPage(1)
            : total > 20
              ? [{ ...job("j-21", "padaria antiga"), status: "AGENDADO" }]
              : [];
        return Promise.resolve({
          ok: true,
          json: async () => ({ jobs: rows, total, page, pageSize: 20 }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    render(<GoogleMapsProspectingView />);
    await screen.findByText("pizzaria nova");
    fireEvent.click(screen.getByText("Próxima"));
    await screen.findByText("padaria antiga");

    // Cancelar recarrega a página atual; ela vem vazia (a busca saiu da
    // lista em outro lugar) e a tela volta sozinha para a página 1.
    total = 20;
    fireEvent.click(screen.getByText("Cancelar"));
    expect(await screen.findByText("pizzaria nova")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("Próxima")).not.toBeInTheDocument(),
    );
  });
});
