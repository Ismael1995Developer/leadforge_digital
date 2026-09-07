// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { ClientTarefasTab } from "./ClientTarefasTab";

let fetchMock: ReturnType<typeof vi.fn>;

function task(overrides: Record<string, unknown>) {
  return {
    id: "task-1",
    title: "Tarefa de teste",
    status: "TODO",
    priority: "MEDIUM",
    type: "TASK",
    workContext: null,
    dueDate: null,
    ...overrides,
  };
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ClientTarefasTab — agrupamento por workContext (correção pós-#296, item 11, teste G/H)", () => {
  it("G) Task com workContext=INTERNAL cai no grupo 'Interna' (nunca junto do legado)", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [task({ id: "t-internal", workContext: "INTERNAL" })],
        page: 1,
        pageSize: 20,
        total: 1,
      }),
    });
    render(<ClientTarefasTab clientId="client-1" />);
    await waitFor(() =>
      expect(screen.getByText("Interna")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Sem contexto / legado")).not.toBeInTheDocument();
  });

  it("H) Task com workContext=null cai no grupo 'Sem contexto / legado' (nunca junto de Interna)", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [task({ id: "t-legacy", workContext: null })],
        page: 1,
        pageSize: 20,
        total: 1,
      }),
    });
    render(<ClientTarefasTab clientId="client-1" />);
    await waitFor(() =>
      expect(screen.getByText("Sem contexto / legado")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Interna")).not.toBeInTheDocument();
  });

  it("INTERNAL e legado (null) juntos → dois grupos SEPARADOS, cada um com sua própria Task", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          task({
            id: "t-internal",
            title: "Task interna",
            workContext: "INTERNAL",
          }),
          task({ id: "t-legacy", title: "Task legada", workContext: null }),
        ],
        page: 1,
        pageSize: 20,
        total: 2,
      }),
    });
    render(<ClientTarefasTab clientId="client-1" />);
    await waitFor(() =>
      expect(screen.getByText("Interna")).toBeInTheDocument(),
    );
    expect(screen.getByText("Sem contexto / legado")).toBeInTheDocument();
    expect(screen.getByText("Task interna")).toBeInTheDocument();
    expect(screen.getByText("Task legada")).toBeInTheDocument();
  });
});
