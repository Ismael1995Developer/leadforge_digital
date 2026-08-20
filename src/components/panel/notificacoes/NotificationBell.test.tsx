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
import { NotificationBell } from "./NotificationBell";

let fetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(body: unknown) {
  return Promise.resolve({
    ok: true,
    json: () => Promise.resolve(body),
  } as Response);
}

const ACTIVITY_NOTIFICATION = {
  id: "n1",
  type: "task.activity_missing",
  title: "Sem atividade registrada",
  message:
    "Você está em sua jornada e está há 18 minutos sem uma tarefa em andamento.",
  entityType: null,
  entityId: null,
  readAt: null,
  createdAt: "2026-08-19T13:00:00.000Z",
};

beforeEach(() => {
  fetchMock = vi.fn((url: string) => {
    if (url.includes("/nao-lidas")) return jsonResponse({ count: 0 });
    if (url.endsWith("/notificacoes?pageSize=10"))
      return jsonResponse({
        notifications: [],
        total: 0,
        page: 1,
        pageSize: 10,
      });
    return jsonResponse({ ok: true });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("NotificationBell — sino do painel (Fase 11)", () => {
  it("busca o contador de não lidas ao montar e mostra o badge quando > 0", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 3 });
      return jsonResponse({
        notifications: [],
        total: 0,
        page: 1,
        pageSize: 10,
      });
    });

    render(<NotificationBell />);

    await waitFor(() => expect(screen.getByText("3")).toBeInTheDocument());
  });

  it("sem notificações não lidas → nenhum badge visível", async () => {
    render(<NotificationBell />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("clicar no sino abre o dropdown e lista as últimas notificações", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 1 });
      if (url.includes("/notificacoes?pageSize=10"))
        return jsonResponse({
          notifications: [ACTIVITY_NOTIFICATION],
          total: 1,
          page: 1,
          pageSize: 10,
        });
      return jsonResponse({ ok: true });
    });

    render(<NotificationBell />);
    fireEvent.click(screen.getByRole("button", { name: "Notificações" }));

    await waitFor(() =>
      expect(screen.getByText("Sem atividade registrada")).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/18 minutos sem uma tarefa em andamento/),
    ).toBeInTheDocument();
    // Ausência de atividade tem ações dedicadas (Regra 6 do briefing) — nunca
    // inicia uma tarefa sozinho, só oferece atalhos.
    expect(
      screen.getByRole("link", { name: "Abrir Meu Dia" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Ver Tarefas" }),
    ).toBeInTheDocument();
  });

  it("lista vazia mostra o estado vazio, não quebra", async () => {
    render(<NotificationBell />);
    fireEvent.click(screen.getByRole("button", { name: "Notificações" }));

    await waitFor(() =>
      expect(
        screen.getByText("Nenhuma notificação por aqui."),
      ).toBeInTheDocument(),
    );
  });

  it("marcar uma como lida chama o endpoint certo e some o indicador de não lida", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 1 });
      if (url.includes("/notificacoes?pageSize=10"))
        return jsonResponse({
          notifications: [ACTIVITY_NOTIFICATION],
          total: 1,
          page: 1,
          pageSize: 10,
        });
      return jsonResponse({ ok: true });
    });

    render(<NotificationBell />);
    fireEvent.click(screen.getByRole("button", { name: "Notificações" }));
    await waitFor(() =>
      expect(screen.getByText("Sem atividade registrada")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Marcar como lida" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/notificacoes/n1/ler",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    expect(
      screen.queryByRole("button", { name: "Marcar como lida" }),
    ).not.toBeInTheDocument();
  });

  it("marcar todas como lidas chama o endpoint certo e zera o badge", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 2 });
      if (url.includes("/notificacoes?pageSize=10"))
        return jsonResponse({
          notifications: [ACTIVITY_NOTIFICATION],
          total: 1,
          page: 1,
          pageSize: 10,
        });
      return jsonResponse({ ok: true });
    });

    render(<NotificationBell />);
    await waitFor(() => expect(screen.getByText("2")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Notificações" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Marcar todas como lidas/ }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Marcar todas como lidas/ }),
    );

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/notificacoes/ler-todas",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    expect(screen.queryByText("2")).not.toBeInTheDocument();
  });

  it("nunca renderiza HTML/scripts vindos do backend — título/mensagem tratados como texto puro", async () => {
    const malicious = {
      ...ACTIVITY_NOTIFICATION,
      id: "n-malicioso",
      title: "<img src=x onerror=alert(1)>",
      message: "<script>window.__pwned = true;</script>Texto legítimo",
    };
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 1 });
      if (url.includes("/notificacoes?pageSize=10"))
        return jsonResponse({
          notifications: [malicious],
          total: 1,
          page: 1,
          pageSize: 10,
        });
      return jsonResponse({ ok: true });
    });

    const { container } = render(<NotificationBell />);
    fireEvent.click(screen.getByRole("button", { name: "Notificações" }));

    await waitFor(() =>
      expect(
        screen.getByText("<img src=x onerror=alert(1)>"),
      ).toBeInTheDocument(),
    );
    // A string aparece como TEXTO literal — nenhuma tag foi de fato criada
    // no DOM (React escapa por padrão; este componente nunca usa
    // dangerouslySetInnerHTML).
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(
      (window as unknown as { __pwned?: boolean }).__pwned,
    ).toBeUndefined();
  });
});
