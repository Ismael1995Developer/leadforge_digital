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
import { BoltenActionsPanel } from "./BoltenActionsPanel";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pendingAction = {
  id: "a1",
  clientId: "c1",
  clientName: "Loja Alfa",
  projectName: "Projeto Alfa",
  externalProjectId: "proj-1",
  action: "DEACTIVATE_PROJECT",
  status: "PENDING",
  reason: "SUSPENDED",
  requestedAt: "2026-10-26T15:00:00.000Z",
  appliedAt: null,
  confirmedAt: null,
  confirmedByName: null,
  cancelledAt: null,
  cancelReason: null,
  note: null,
};

function list(overrides: Record<string, unknown> = {}) {
  return {
    enabled: true,
    queueMode: "legacy",
    view: "pending",
    items: [pendingAction],
    page: 1,
    pageSize: 20,
    total: 1,
    pendingTotal: 1,
    historyTotal: 0,
    ...overrides,
  };
}

function ok(json: unknown) {
  return { ok: true, status: 200, json: async () => json };
}

describe("BoltenActionsPanel", () => {
  it("mostra a pendência com o botão de confirmação e sem Desativar/Reativar", async () => {
    fetchMock.mockResolvedValue(ok(list()));
    render(<BoltenActionsPanel />);

    expect(await screen.findByText("Loja Alfa")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Confirmar que executei na Bolten",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^(Desativar|Reativar) projeto/ }),
    ).toBeNull();
    expect(screen.queryByText(/cancelar/i)).toBeNull();
  });

  it("estado vazio de pendências", async () => {
    fetchMock.mockResolvedValue(
      ok(list({ items: [], total: 0, pendingTotal: 0 })),
    );
    render(<BoltenActionsPanel />);
    expect(
      await screen.findByText("Nenhuma ação pendente na Bolten."),
    ).toBeInTheDocument();
  });

  it("em modo de prévia avisa e não oferece confirmar", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("previsao")
        ? ok({
            preview: {
              linkedOff: 2,
              wouldCreate: { DEACTIVATE_PROJECT: 2, REACTIVATE_PROJECT: 0 },
              items: [],
            },
          })
        : ok(list({ enabled: false })),
    );
    render(<BoltenActionsPanel />);

    expect(
      await screen.findByText("As ações Bolten ainda estão em modo de prévia."),
    ).toBeInTheDocument();
    expect(await screen.findByText(/2 desativação\(ões\)/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Confirmar que executei na Bolten",
      }),
    ).toBeNull();
  });

  it("depois do cutover (BOLTEN_QUEUE=framework) a lista é só histórico", async () => {
    fetchMock.mockResolvedValue(
      ok(list({ enabled: false, queueMode: "framework" })),
    );
    render(<BoltenActionsPanel />);

    expect(
      await screen.findByText(/agora é operada em Configurações → Provedores/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Histórico das ações registradas/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/confirme aqui/)).toBeNull();
    expect(screen.getByText("Loja Alfa")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Confirmar que executei na Bolten",
      }),
    ).toBeNull();
    // Nem a prévia da implantação legada é buscada.
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes("previsao")),
    ).toBe(false);
  });

  it("modal: mostra os dados e o aviso, envia appliedAt e recarrega a lista", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return ok({ action: { ...pendingAction, status: "APPLIED" } });
      }
      return ok(list());
    });
    render(<BoltenActionsPanel />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Confirmar que executei na Bolten",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("proj-1");
    expect(dialog).toHaveTextContent(
      "Esta confirmação apenas registra uma ação executada manualmente na Bolten.",
    );
    fireEvent.change(screen.getByLabelText(/Observação/), {
      target: { value: "Feito" },
    });
    fireEvent.submit(dialog.querySelector("form")!);

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([, init]) => init?.method === "POST",
      );
      expect(post?.[0]).toBe("/api/painel/bolten-acoes/a1/confirmar");
      const body = JSON.parse(post?.[1].body);
      expect(body.note).toBe("Feito");
      expect(new Date(body.appliedAt).getTime()).toBeLessThanOrEqual(
        Date.now(),
      );
      expect(body).not.toHaveProperty("tenantId");
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Execução registrada.",
    );
  });

  it("409: mostra a mensagem de ação não mais necessária e recarrega", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? {
            ok: false,
            status: 409,
            json: async () => ({
              error: "Esta ação não é mais necessária. Atualize a lista.",
            }),
          }
        : ok(list()),
    );
    render(<BoltenActionsPanel />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Confirmar que executei na Bolten",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.submit(dialog.querySelector("form")!);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Esta ação não é mais necessária. Atualize a lista.",
    );
    const listCalls = fetchMock.mock.calls.filter(
      ([, init]) => init?.method !== "POST",
    );
    expect(listCalls.length).toBeGreaterThanOrEqual(2);
  });

  it("403 na confirmação e erro genérico têm mensagens próprias", async () => {
    let status = 403;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? { ok: false, status, json: async () => ({}) }
        : ok(list()),
    );
    render(<BoltenActionsPanel />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Confirmar que executei na Bolten",
      }),
    );
    const form = (await screen.findByRole("dialog")).querySelector("form")!;
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Você não tem permissão",
    );

    status = 500;
    fireEvent.submit(form);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Não foi possível registrar a execução.",
      ),
    );
  });

  it("histórico mostra APPLIED e CANCELLED com seus campos", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("view=history")
        ? ok(
            list({
              view: "history",
              total: 2,
              historyTotal: 2,
              items: [
                {
                  ...pendingAction,
                  id: "h1",
                  status: "APPLIED",
                  appliedAt: "2026-10-26T12:00:00.000Z",
                  confirmedAt: "2026-10-26T16:00:00.000Z",
                  confirmedByName: "Maria Admin",
                  note: "Feito pela Área do Parceiro",
                },
                {
                  ...pendingAction,
                  id: "h2",
                  clientName: "Loja Beta",
                  status: "CANCELLED",
                  cancelledAt: "2026-10-27T10:00:00.000Z",
                  cancelReason: "SYSTEM_STALE",
                },
              ],
            }),
          )
        : ok(list()),
    );
    render(<BoltenActionsPanel />);
    fireEvent.click(await screen.findByRole("tab", { name: /Histórico/ }));

    expect(await screen.findByText("Maria Admin")).toBeInTheDocument();
    expect(screen.getByText(/Feito pela Área do Parceiro/)).toBeInTheDocument();
    expect(screen.getByText("Loja Beta")).toBeInTheDocument();
    expect(screen.getByText(/deixou de ser necessária/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Confirmar que executei na Bolten",
      }),
    ).toBeNull();
  });

  it("histórico vazio", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("view=history")
        ? ok(list({ view: "history", items: [], total: 0 }))
        : ok(list()),
    );
    render(<BoltenActionsPanel />);
    fireEvent.click(await screen.findByRole("tab", { name: /Histórico/ }));
    expect(
      await screen.findByText("Nenhuma ação confirmada ou cancelada ainda."),
    ).toBeInTheDocument();
  });

  it("sem permissão (403) não renderiza nada", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({}),
    });
    const { container } = render(<BoltenActionsPanel />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
