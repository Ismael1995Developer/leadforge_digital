// @vitest-environment jsdom
/**
 * Histórico de pesquisas paginado: antes só as 100 mais recentes vinham do
 * servidor e as antigas sumiam da lista sem como chegar nelas.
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
import { SearchHistoryPanel } from "./SearchHistoryPanel";

function search(id: string, name: string) {
  return {
    id,
    name,
    keyword: "pizzaria",
    city: "Recife",
    state: "PE",
    segment: null,
    category: null,
    source: "GOOGLE_MAPS_SCRAPER",
    lastRunAt: "2026-10-01T12:00:00.000Z",
    lastRunCount: 3,
    createdAt: "2026-10-01T12:00:00.000Z",
    archivedAt: null,
    companiesCount: 3,
    activeJobCount: 0,
    lastJobStatus: "CONCLUIDO",
  };
}

let fetchMock: ReturnType<typeof vi.fn>;
let total = 25;

beforeEach(() => {
  total = 25;
  fetchMock = vi.fn((url: string) => {
    const parsed = new URL(url, "http://localhost");
    if (parsed.pathname === "/api/painel/prospect/searches") {
      const page = Number(parsed.searchParams.get("page"));
      const archived = parsed.searchParams.get("includeArchived") === "1";
      const lastPage = Math.ceil(total / 20);
      const rows =
        page > lastPage
          ? []
          : [
              search(
                `s-${page}`,
                `${archived ? "Arquivadas" : "Ativas"} página ${page}`,
              ),
            ];
      return Promise.resolve({
        ok: true,
        json: async () => ({ searches: rows, total, page, pageSize: 20 }),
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

async function open() {
  render(<SearchHistoryPanel />);
  fireEvent.click(screen.getByText("Histórico de pesquisas"));
  return screen.findByText("Ativas página 1");
}

describe("SearchHistoryPanel — paginação", () => {
  it("Próxima e Anterior navegam pelas pesquisas antigas", async () => {
    await open();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/prospect/searches?page=1",
    );
    expect(screen.getByText(/Página 1 de 2/)).toBeInTheDocument();

    fireEvent.click(screen.getByText("Próxima"));
    expect(await screen.findByText("Ativas página 2")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/prospect/searches?page=2",
    );

    fireEvent.click(screen.getByText("Anterior"));
    expect(await screen.findByText("Ativas página 1")).toBeInTheDocument();
  });

  it("marcar 'Mostrar arquivadas' volta para a página 1", async () => {
    await open();
    fireEvent.click(screen.getByText("Próxima"));
    await screen.findByText("Ativas página 2");

    fireEvent.click(screen.getByLabelText("Mostrar arquivadas"));
    expect(await screen.findByText("Arquivadas página 1")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/prospect/searches?page=1&includeArchived=1",
    );
  });

  it("arquivar a última da página volta para a anterior", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await open();
    fireEvent.click(screen.getByText("Próxima"));
    await screen.findByText("Ativas página 2");

    // Arquivar recarrega a página atual; sem a pesquisa arquivada a página 2
    // vem vazia e a lista volta sozinha para a página 1.
    total = 20;
    fireEvent.click(screen.getByText("Arquivar"));
    expect(await screen.findByText("Ativas página 1")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/painel/prospect/searches/s-2/archive",
      { method: "POST" },
    );
    await waitFor(() =>
      expect(screen.queryByText("Próxima")).not.toBeInTheDocument(),
    );
  });
});
