// @vitest-environment jsdom
/**
 * "Importar todos" na linha da busca: um clique (com confirmação) importa
 * tudo o que a busca encontrou. A tela manda só o `jobId` — a lista de
 * empresas é do servidor.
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

function job(
  id: string,
  keyword: string,
  overrides: Partial<{ status: string; resultCount: number }> = {},
) {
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
    ...overrides,
  };
}

let fetchMock: ReturnType<typeof vi.fn>;
let confirmMock: ReturnType<typeof vi.fn>;

function serveJobs(jobs: ReturnType<typeof job>[]) {
  fetchMock.mockImplementation((url: string) =>
    Promise.resolve({
      ok: true,
      json: async () =>
        url.startsWith("/api/painel/prospect/scrape-jobs?")
          ? { jobs, total: jobs.length, page: 1, pageSize: 20 }
          : url === "/api/painel/prospect/companies/import"
            ? {
                results: [
                  { companyName: "A", alreadyConverted: false },
                  { companyName: "B", alreadyConverted: true },
                ],
              }
            : {},
    }),
  );
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  confirmMock = vi.fn(() => true);
  vi.stubGlobal("confirm", confirmMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const importCalls = () =>
  fetchMock.mock.calls.filter(
    ([url]) => url === "/api/painel/prospect/companies/import",
  );

describe("GoogleMapsProspectingView — Importar todos", () => {
  it("confirma e envia só o jobId da busca", async () => {
    serveJobs([job("j-1", "pizzaria")]);
    render(<GoogleMapsProspectingView />);

    fireEvent.click(await screen.findByText("Importar todos"));

    await waitFor(() => expect(importCalls()).toHaveLength(1));
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(confirmMock.mock.calls[0][0]).toContain("pizzaria");
    const [, init] = importCalls()[0];
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ jobId: "j-1" });
  });

  it("sem confirmar, não importa nada", async () => {
    serveJobs([job("j-1", "pizzaria")]);
    confirmMock.mockReturnValue(false);
    render(<GoogleMapsProspectingView />);

    fireEvent.click(await screen.findByText("Importar todos"));

    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(importCalls()).toHaveLength(0);
  });

  it("não aparece em busca em andamento nem em busca sem resultado", async () => {
    serveJobs([
      job("j-1", "em andamento", { status: "PROCESSANDO" }),
      job("j-2", "agendada", { status: "AGENDADO" }),
      job("j-3", "vazia", { resultCount: 0 }),
    ]);
    render(<GoogleMapsProspectingView />);

    expect(await screen.findByText("vazia")).toBeInTheDocument();
    expect(screen.queryByText("Importar todos")).not.toBeInTheDocument();
  });

  it("'Importar todas as buscas' confirma e envia { all: true }", async () => {
    serveJobs([job("j-1", "pizzaria"), job("j-2", "padaria")]);
    render(<GoogleMapsProspectingView />);

    fireEvent.click(await screen.findByText("Importar todas as buscas"));

    await waitFor(() => expect(importCalls()).toHaveLength(1));
    expect(confirmMock.mock.calls[0][0]).toContain("TODAS as buscas");
    expect(JSON.parse(importCalls()[0][1].body)).toEqual({ all: true });
  });

  it("'Importar todas as buscas' sem confirmar não importa nada", async () => {
    serveJobs([job("j-1", "pizzaria")]);
    confirmMock.mockReturnValue(false);
    render(<GoogleMapsProspectingView />);

    fireEvent.click(await screen.findByText("Importar todas as buscas"));

    expect(importCalls()).toHaveLength(0);
  });
});
