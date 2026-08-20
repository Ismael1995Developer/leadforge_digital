// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
  act,
} from "@testing-library/react";
import { NotificationBell } from "./NotificationBell";

const POLL_MS = 30_000;

let fetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(body: unknown) {
  return Promise.resolve({
    ok: true,
    json: () => Promise.resolve(body),
  } as Response);
}

/** Mock mínimo da `Notification` API do navegador — jsdom não a implementa
 *  (confirmado: `"Notification" in window` é `false` por padrão), então os
 *  testes de notificação nativa (Fase 12) stubam explicitamente aqui. */
class MockNotification {
  static permission: NotificationPermission = "default";
  static requestPermission = vi.fn(
    async (): Promise<NotificationPermission> => MockNotification.permission,
  );
  static instances: MockNotification[] = [];
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(
    public title: string,
    public options?: NotificationOptions,
  ) {
    MockNotification.instances.push(this);
  }
}

function notifList(items: unknown[]) {
  return jsonResponse({
    notifications: items,
    total: items.length,
    page: 1,
    pageSize: 10,
  });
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

describe("NotificationBell — notificações nativas do navegador (Fase 12)", () => {
  const NEW_ITEM = {
    id: "n-nova",
    type: "task.activity_missing",
    title: "Sem atividade registrada",
    message: "Você está há 20 minutos sem uma tarefa em andamento.",
    entityType: null,
    entityId: null,
    readAt: null,
    createdAt: "2026-08-19T14:00:00.000Z",
  };

  beforeEach(() => {
    window.localStorage.clear();
    MockNotification.instances = [];
    MockNotification.permission = "default";
    MockNotification.requestPermission = vi.fn(
      async () => MockNotification.permission,
    );
    vi.stubGlobal("Notification", MockNotification);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("1. permissão 'default' → botão 'Ativar notificações do navegador' disponível", async () => {
    MockNotification.permission = "default";
    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole("button", { name: "Notificações" }));

    expect(
      screen.getByRole("button", {
        name: "Ativar notificações do navegador",
      }),
    ).toBeInTheDocument();
  });

  it("2. clique solicita permissão (nunca automático) e atualiza o estado", async () => {
    MockNotification.permission = "default";
    MockNotification.requestPermission = vi.fn(async () => "granted");

    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole("button", { name: "Notificações" }));

    expect(MockNotification.requestPermission).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Ativar notificações do navegador" }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(MockNotification.requestPermission).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Notificações do navegador: Ativadas"),
    ).toBeInTheDocument();
  });

  it("3. granted + notificação nova (após o baseline) → dispara popup nativo", async () => {
    MockNotification.permission = "granted";
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 0 });
      if (url.includes("/notificacoes?pageSize=10")) return notifList([]);
      return jsonResponse({ ok: true });
    });

    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0); // baseline (lista vazia)
    });

    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 1 });
      if (url.includes("/notificacoes?pageSize=10"))
        return notifList([NEW_ITEM]);
      return jsonResponse({ ok: true });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS); // 2º poll: a novidade aparece
    });

    expect(MockNotification.instances).toHaveLength(1);
    expect(MockNotification.instances[0].title).toBe(NEW_ITEM.title);
    expect(MockNotification.instances[0].options?.body).toBe(NEW_ITEM.message);
  });

  it("4. denied → nenhum popup, mesmo com notificação nova", async () => {
    MockNotification.permission = "denied";
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 0 });
      if (url.includes("/notificacoes?pageSize=10")) return notifList([]);
      return jsonResponse({ ok: true });
    });

    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 1 });
      if (url.includes("/notificacoes?pageSize=10"))
        return notifList([NEW_ITEM]);
      return jsonResponse({ ok: true });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });

    expect(MockNotification.instances).toHaveLength(0);
  });

  it("5. primeira carga (baseline) não dispara popup pras não lidas já existentes", async () => {
    MockNotification.permission = "granted";
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 3 });
      if (url.includes("/notificacoes?pageSize=10"))
        return notifList([
          NEW_ITEM,
          { ...NEW_ITEM, id: "n-antiga-2" },
          { ...NEW_ITEM, id: "n-antiga-3" },
        ]);
      return jsonResponse({ ok: true });
    });

    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0); // 1ª carga: 3 não lidas já existiam
    });

    expect(MockNotification.instances).toHaveLength(0);
  });

  it("6. o mesmo id não dispara popup duas vezes em polls sucessivos", async () => {
    MockNotification.permission = "granted";
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 0 });
      if (url.includes("/notificacoes?pageSize=10")) return notifList([]);
      return jsonResponse({ ok: true });
    });

    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0); // baseline vazio
    });

    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 1 });
      if (url.includes("/notificacoes?pageSize=10"))
        return notifList([NEW_ITEM]);
      return jsonResponse({ ok: true });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS); // 2º poll: dispara 1x
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS); // 3º poll: MESMO id de novo
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS); // 4º poll: MESMO id de novo
    });

    expect(MockNotification.instances).toHaveLength(1);
  });

  it("7. uma notificação nova aparecendo num poll posterior dispara normalmente", async () => {
    MockNotification.permission = "granted";
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 0 });
      if (url.includes("/notificacoes?pageSize=10")) return notifList([]);
      return jsonResponse({ ok: true });
    });

    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0); // baseline vazio
    });

    // 2º poll: a NEW_ITEM aparece — dispara.
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 1 });
      if (url.includes("/notificacoes?pageSize=10"))
        return notifList([NEW_ITEM]);
      return jsonResponse({ ok: true });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    expect(MockNotification.instances).toHaveLength(1);

    // 3º poll: uma SEGUNDA notificação, distinta, aparece — dispara também.
    const SECOND_ITEM = { ...NEW_ITEM, id: "n-outra", title: "Outra coisa" };
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 2 });
      if (url.includes("/notificacoes?pageSize=10"))
        return notifList([SECOND_ITEM, NEW_ITEM]);
      return jsonResponse({ ok: true });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });

    expect(MockNotification.instances).toHaveLength(2);
    expect(MockNotification.instances[1].title).toBe("Outra coisa");
  });

  it("8. texto malicioso continua sendo passado como texto puro pro popup nativo", async () => {
    MockNotification.permission = "granted";
    const malicious = {
      ...NEW_ITEM,
      id: "n-malicioso",
      title: "<img src=x onerror=alert(1)>",
      message: "<script>window.__pwned2 = true;</script>",
    };
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 0 });
      if (url.includes("/notificacoes?pageSize=10")) return notifList([]);
      return jsonResponse({ ok: true });
    });
    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 1 });
      if (url.includes("/notificacoes?pageSize=10"))
        return notifList([malicious]);
      return jsonResponse({ ok: true });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });

    expect(MockNotification.instances).toHaveLength(1);
    expect(MockNotification.instances[0].title).toBe(malicious.title);
    expect(MockNotification.instances[0].options?.body).toBe(malicious.message);
    expect(
      (window as unknown as { __pwned2?: boolean }).__pwned2,
    ).toBeUndefined();
  });

  it("9. falha da API do navegador ao construir a notificação não quebra o sino", async () => {
    MockNotification.permission = "granted";
    class ThrowingNotification extends MockNotification {
      constructor(title: string, options?: NotificationOptions) {
        super(title, options);
        throw new Error("navegador recusou");
      }
    }
    vi.stubGlobal("Notification", ThrowingNotification);
    Object.assign(ThrowingNotification, { permission: "granted" });

    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 0 });
      if (url.includes("/notificacoes?pageSize=10")) return notifList([]);
      return jsonResponse({ ok: true });
    });
    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 1 });
      if (url.includes("/notificacoes?pageSize=10"))
        return notifList([NEW_ITEM]);
      return jsonResponse({ ok: true });
    });

    // Nunca lança (Regra 7) — se lançasse, este await já teria rejeitado e
    // falhado o teste antes de chegar nas asserções abaixo.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    // Flush extra: os fetches do poll (2 níveis de .then) às vezes precisam
    // de mais um giro do microtask queue além do que advanceTimersByTimeAsync
    // já cobre pra React comitar o re-render antes da asserção abaixo.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // O resto do sino continua funcionando normalmente (contador de não
    // lidas, sempre visível no botão, independe da notificação nativa).
    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("10. ambiente sem Notification API (unsupported) — sino continua funcionando normalmente", async () => {
    vi.unstubAllGlobals(); // remove o stub de Notification (jsdom não tem por padrão)
    fetchMock = vi.fn((url: string) => {
      if (url.includes("/nao-lidas")) return jsonResponse({ count: 2 });
      if (url.includes("/notificacoes?pageSize=10"))
        return notifList([NEW_ITEM]);
      return jsonResponse({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<NotificationBell />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Notificações" }));
      await vi.advanceTimersByTimeAsync(0);
    });

    // Badge e lista funcionam normalmente — nenhuma linha de permissão de
    // navegador aparece (Regra 6: some sozinho quando não suportado).
    expect(screen.getAllByText("2").length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", {
        name: "Ativar notificações do navegador",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Notificações do navegador: Ativadas"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Permissão bloqueada no navegador"),
    ).not.toBeInTheDocument();
  });
});
