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

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { ProjetosWorkspaceView } from "./ProjetosWorkspaceView";
import { makeCard } from "./fixtures.test-utils";

const COUNTS = {
  ALL: 1,
  PLANNING: 0,
  DEVELOPMENT: 0,
  QA: 0,
  BETA: 1,
  WARRANTY: 0,
  COMPLETED: 0,
};

const fetchMock = vi.fn();

function respond(body: unknown, ok = true, status = 200) {
  return Promise.resolve({ ok, status, json: async () => body });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ProjetosWorkspaceView", () => {
  it("mostra skeleton enquanto carrega", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<ProjetosWorkspaceView isAdmin />);
    expect(screen.getAllByTestId("projeto-skeleton").length).toBeGreaterThan(0);
  });

  it("erro com retry — nunca tela branca", async () => {
    fetchMock.mockReturnValueOnce(respond({ error: "Falhou" }, false, 500));
    render(<ProjetosWorkspaceView isAdmin />);
    expect(await screen.findByText("Falhou")).toBeVisible();

    fetchMock.mockReturnValueOnce(
      respond({ filter: "ALL", counts: COUNTS, projects: [makeCard()] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Integração B2B/B2C")).toBeVisible();
  });

  it("vazio: 'Nenhum projeto criado.' com Novo projeto para admin", async () => {
    fetchMock.mockReturnValue(
      respond({
        filter: "ALL",
        counts: { ...COUNTS, ALL: 0, BETA: 0 },
        projects: [],
      }),
    );
    render(<ProjetosWorkspaceView isAdmin />);
    expect(await screen.findByText("Nenhum projeto criado.")).toBeVisible();
    expect(
      screen.getAllByRole("button", { name: /Novo projeto/ }).length,
    ).toBeGreaterThan(0);
  });

  it("colaborador não vê Novo projeto", async () => {
    fetchMock.mockReturnValue(
      respond({ filter: "ALL", counts: COUNTS, projects: [makeCard()] }),
    );
    render(<ProjetosWorkspaceView isAdmin={false} />);
    await screen.findByText("Integração B2B/B2C");
    expect(screen.queryByRole("button", { name: /Novo projeto/ })).toBeNull();
  });

  it("card mostra progresso das tarefas planejadas, horas, tickets e reserva", async () => {
    fetchMock.mockReturnValue(
      respond({ filter: "ALL", counts: COUNTS, projects: [makeCard()] }),
    );
    render(<ProjetosWorkspaceView isAdmin />);
    await screen.findByText("Integração B2B/B2C");
    expect(screen.getByText("80%")).toBeVisible();
    expect(screen.getByText("31h / 42h")).toBeVisible();
    expect(screen.getByText("8 / 10")).toBeVisible();
    expect(screen.getByText("5")).toBeVisible();
    expect(screen.getByText("1h40 restante")).toBeVisible();
    expect(screen.getByRole("link", { name: /Abrir projeto/ })).toHaveAttribute(
      "href",
      "/dashboard/planejamentos/plan-1",
    );
  });

  it("filtro envia o CODE da etapa, não o rótulo", async () => {
    fetchMock.mockReturnValue(
      respond({ filter: "ALL", counts: COUNTS, projects: [makeCard()] }),
    );
    render(<ProjetosWorkspaceView isAdmin />);
    await screen.findByText("Integração B2B/B2C");

    fireEvent.click(screen.getByRole("tab", { name: /Beta/ }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        "/api/painel/planejamentos?filtro=BETA",
      ),
    );
  });
});
