// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";

vi.mock("@backend/lib/notificacoes/navigation", () => ({
  navigateTo: vi.fn(),
}));
vi.mock("@backend/lib/spaces/actions", () => ({ setActiveSpace: vi.fn() }));

import { NotificationBell } from "./NotificationBell";
import { navigateTo } from "@backend/lib/notificacoes/navigation";
import { setActiveSpace } from "@backend/lib/spaces/actions";

/**
 * Notificações de OS no sino: aviso na tela, contador e link direto.
 *
 * O aviso na tela é DENTRO da aplicação — funciona só enquanto ela está
 * aberta e NUNCA pede permissão ao navegador. Nenhum teste abaixo pode depender
 * de `Notification.requestPermission`, e um deles garante que ele jamais é
 * chamado.
 */

const POLL_MS = 30_000;
const TOAST_MS = 10_000;

let fetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(body: unknown) {
  return Promise.resolve({
    ok: true,
    json: () => Promise.resolve(body),
  } as Response);
}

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

function os(over: Record<string, unknown> = {}) {
  return {
    id: "n-os-1",
    space: "myfamily",
    type: "ticket.created",
    title: "Novo chamado OS-2026-000042",
    message: "Relatório não abre — aguardando triagem.",
    entityType: "ticket",
    entityId: "tkt-42",
    readAt: null,
    createdAt: "2026-09-21T14:00:00.000Z",
    ...over,
  };
}

/** O que a API devolve em cada poll: a lista muda entre eles. */
let lista: unknown[] = [];

function montarApi() {
  fetchMock = vi.fn((url: string) => {
    if (url.includes("/nao-lidas"))
      return jsonResponse({ count: lista.length });
    if (url.includes("/notificacoes?pageSize=10"))
      return jsonResponse({
        notifications: lista,
        total: lista.length,
        page: 1,
        pageSize: 10,
      });
    return jsonResponse({ ok: true });
  });
  vi.stubGlobal("fetch", fetchMock);
}

/** Monta, deixa o 1º poll (baseline) passar e devolve o controle. */
async function montarComBaseline(baseline: unknown[] = []) {
  lista = baseline;
  render(<NotificationBell />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

/** Faz aparecer uma novidade e roda o poll seguinte. */
async function chegar(...novas: unknown[]) {
  lista = [...novas, ...lista];
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_MS);
  });
}

const aviso = () =>
  screen.queryByRole("region", { name: "Avisos de chamados" });

beforeEach(() => {
  window.localStorage.clear();
  MockNotification.instances = [];
  MockNotification.permission = "default";
  MockNotification.requestPermission = vi.fn(
    async () => MockNotification.permission,
  );
  vi.stubGlobal("Notification", MockNotification);
  vi.mocked(navigateTo).mockReset();
  vi.mocked(setActiveSpace).mockReset();
  vi.mocked(setActiveSpace).mockResolvedValue(undefined);
  montarApi();
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("aviso na tela — quando aparece", () => {
  it("uma OS nova depois do baseline abre o aviso, com título, mensagem e 'Abrir OS'", async () => {
    await montarComBaseline();

    await chegar(os());

    const regiao = aviso();
    expect(regiao).toBeInTheDocument();
    expect(
      within(regiao as HTMLElement).getByText("Novo chamado OS-2026-000042"),
    ).toBeVisible();
    expect(
      within(regiao as HTMLElement).getByText(
        "Relatório não abre — aguardando triagem.",
      ),
    ).toBeVisible();
    expect(
      within(regiao as HTMLElement).getByRole("link", { name: "Abrir OS" }),
    ).toHaveAttribute("href", "/dashboard/tickets?ticketId=tkt-42");
  });

  it("o aviso é anunciado a leitores de tela (role status, região polida)", async () => {
    await montarComBaseline();
    await chegar(os());

    const regiao = aviso() as HTMLElement;
    expect(regiao).toHaveAttribute("aria-live", "polite");
    expect(within(regiao).getByRole("status")).toBeInTheDocument();
  });

  it("a primeira carga (baseline) NÃO explode avisos do que já existia", async () => {
    // Ao abrir o painel, as notificações não lidas de ontem não podem virar
    // uma chuva de avisos.
    await montarComBaseline([os({ id: "velha-1" }), os({ id: "velha-2" })]);

    expect(aviso()).not.toBeInTheDocument();
  });

  it("o contador de não lidas continua sendo do sino", async () => {
    await montarComBaseline();
    await chegar(os());

    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("o MESMO id não avisa duas vezes em polls sucessivos", async () => {
    await montarComBaseline();
    await chegar(os());
    fireEvent.click(screen.getByRole("button", { name: "Fechar aviso" }));
    expect(aviso()).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });

    expect(aviso()).not.toBeInTheDocument();
  });

  it("notificação JÁ lida não avisa", async () => {
    await montarComBaseline();
    await chegar(os({ readAt: "2026-09-21T14:01:00.000Z" }));

    expect(aviso()).not.toBeInTheDocument();
  });

  it("só notificação de OS avisa: outros tipos seguem só no sino", async () => {
    await montarComBaseline();
    await chegar({
      id: "n-tarefa",
      type: "task.activity_missing",
      title: "Sem atividade registrada",
      message: "Você está há 20 minutos sem uma tarefa em andamento.",
      entityType: null,
      entityId: null,
      readAt: null,
      createdAt: "2026-09-21T14:00:00.000Z",
    });

    expect(aviso()).not.toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument(); // o contador, sim
  });

  it("'ticket.*' SEM a OS de destino não vira aviso — não haveria para onde levar", async () => {
    await montarComBaseline();
    await chegar(os({ entityId: null }));
    expect(aviso()).not.toBeInTheDocument();

    await chegar(os({ id: "n-2", entityType: "task" }));
    expect(aviso()).not.toBeInTheDocument();
  });
});

describe("aviso na tela — sem permissão do navegador", () => {
  it("NUNCA solicita permissão — nem ao montar, nem ao avisar, nem ao clicar", async () => {
    await montarComBaseline();
    await chegar(os());
    fireEvent.click(screen.getByRole("link", { name: "Abrir OS" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(MockNotification.requestPermission).not.toHaveBeenCalled();
  });

  it("permissão 'default' (a maioria): o aviso na tela é o aviso", async () => {
    MockNotification.permission = "default";
    await montarComBaseline();
    await chegar(os());

    expect(aviso()).toBeInTheDocument();
    expect(MockNotification.instances).toHaveLength(0);
  });

  it("permissão 'denied': o aviso na tela continua funcionando", async () => {
    MockNotification.permission = "denied";
    await montarComBaseline();
    await chegar(os());

    expect(aviso()).toBeInTheDocument();
  });

  it("navegador sem a API de notificação: o aviso na tela continua funcionando", async () => {
    vi.unstubAllGlobals();
    montarApi();
    // `Notification` removida do ambiente.
    // @ts-expect-error — simula o navegador sem a API
    delete window.Notification;
    await montarComBaseline();
    await chegar(os());

    expect(aviso()).toBeInTheDocument();
  });

  it("com permissão JÁ concedida: o aviso interno aparece MESMO ASSIM, além da nativa", async () => {
    // A nativa passa pelo sistema operacional e some com foco em tela cheia,
    // "não perturbe" ou notificações silenciadas. O aviso interno é a garantia
    // de que quem está olhando o painel vê a OS — suprimi-lo quando há
    // permissão deixaria quem a concedeu sem NENHUM aviso.
    MockNotification.permission = "granted";
    await montarComBaseline();
    await chegar(os());

    // A nativa continua funcionando (comportamento da Fase 12 preservado)...
    expect(MockNotification.instances).toHaveLength(1);
    expect(MockNotification.instances[0].title).toBe(
      "Novo chamado OS-2026-000042",
    );
    // ...e o aviso interno aparece, com o link para a OS.
    const regiao = aviso();
    expect(regiao).toBeInTheDocument();
    expect(
      within(regiao as HTMLElement).getByText("Novo chamado OS-2026-000042"),
    ).toBeVisible();
    expect(
      within(regiao as HTMLElement).getByRole("link", { name: "Abrir OS" }),
    ).toHaveAttribute("href", "/dashboard/tickets?ticketId=tkt-42");
  });

  it("com a nativa ativa, o aviso interno respeita os mesmos limites (3 no máximo, some sozinho)", async () => {
    MockNotification.permission = "granted";
    await montarComBaseline();
    await chegar(
      os({ id: "n4", title: "OS quarta" }),
      os({ id: "n3", title: "OS terceira" }),
      os({ id: "n2", title: "OS segunda" }),
      os({ id: "n1", title: "OS primeira" }),
    );

    expect(within(aviso() as HTMLElement).getAllByRole("status")).toHaveLength(
      3,
    );
    // As nativas não têm o limite de 3: uma por notificação nova.
    expect(MockNotification.instances).toHaveLength(4);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOAST_MS);
    });
    expect(aviso()).not.toBeInTheDocument();
  });

  it("o mesmo id não vira nativa nem aviso interno duas vezes", async () => {
    MockNotification.permission = "granted";
    await montarComBaseline();
    await chegar(os());
    fireEvent.click(screen.getByRole("button", { name: "Fechar aviso" }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });

    expect(MockNotification.instances).toHaveLength(1);
    expect(aviso()).not.toBeInTheDocument();
  });

  it("com permissão concedida, notificação de OUTRO tipo continua só nativa", async () => {
    MockNotification.permission = "granted";
    await montarComBaseline();
    await chegar({
      id: "n-tarefa",
      type: "task.activity_missing",
      title: "Sem atividade registrada",
      message: "Você está há 20 minutos sem uma tarefa em andamento.",
      entityType: null,
      entityId: null,
      readAt: null,
      createdAt: "2026-09-21T14:00:00.000Z",
    });

    expect(MockNotification.instances).toHaveLength(1);
    expect(aviso()).not.toBeInTheDocument();
  });
});

describe("aviso na tela — vida útil", () => {
  it("some sozinho depois de alguns segundos, e a notificação continua NÃO LIDA no sino", async () => {
    await montarComBaseline();
    await chegar(os());
    expect(aviso()).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOAST_MS);
    });

    expect(aviso()).not.toBeInTheDocument();
    // Sumir da tela não é ler: continua contando, e nada foi marcado como lida.
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/ler"))).toBe(
      false,
    );
  });

  it("o botão fechar remove o aviso sem marcar como lida", async () => {
    await montarComBaseline();
    await chegar(os());

    fireEvent.click(screen.getByRole("button", { name: "Fechar aviso" }));

    expect(aviso()).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/ler"))).toBe(
      false,
    );
  });

  it("nunca cobre a tela: no máximo 3, e sobrevivem os MAIS NOVOS", async () => {
    await montarComBaseline();

    // A API devolve o mais novo primeiro.
    await chegar(
      os({
        id: "n4",
        title: "OS quarta",
        createdAt: "2026-09-21T14:04:00.000Z",
      }),
      os({
        id: "n3",
        title: "OS terceira",
        createdAt: "2026-09-21T14:03:00.000Z",
      }),
      os({
        id: "n2",
        title: "OS segunda",
        createdAt: "2026-09-21T14:02:00.000Z",
      }),
      os({
        id: "n1",
        title: "OS primeira",
        createdAt: "2026-09-21T14:01:00.000Z",
      }),
    );

    const regiao = aviso() as HTMLElement;
    expect(within(regiao).getAllByRole("status")).toHaveLength(3);
    expect(within(regiao).getByText("OS quarta")).toBeInTheDocument();
    expect(within(regiao).getByText("OS terceira")).toBeInTheDocument();
    expect(within(regiao).getByText("OS segunda")).toBeInTheDocument();
    expect(within(regiao).queryByText("OS primeira")).not.toBeInTheDocument();
  });

  it("um timer de aviso descartado não fecha um aviso novo", async () => {
    await montarComBaseline();
    await chegar(
      os({ id: "n4", title: "OS quarta" }),
      os({ id: "n3", title: "OS terceira" }),
      os({ id: "n2", title: "OS segunda" }),
      os({ id: "n1", title: "OS primeira" }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOAST_MS - 1);
    });
    // Ainda dentro da janela: os três continuam.
    expect(within(aviso() as HTMLElement).getAllByRole("status")).toHaveLength(
      3,
    );
  });
});

describe("aviso na tela — texto é só texto", () => {
  it("título/mensagem com HTML nunca viram marcação", async () => {
    await montarComBaseline();
    await chegar(
      os({
        title: '<img src=x onerror="alert(1)">',
        message: "<script>alert(2)</script>",
      }),
    );

    const regiao = aviso() as HTMLElement;
    expect(regiao.querySelector("img")).toBeNull();
    expect(regiao.querySelector("script")).toBeNull();
    expect(
      within(regiao).getByText('<img src=x onerror="alert(1)">'),
    ).toBeVisible();
  });

  it("o destino é SEMPRE a rota fixa de chamados, com o id codificado", async () => {
    await montarComBaseline();
    await chegar(os({ entityId: 'x"&next=//evil.example/' }));

    const href = within(aviso() as HTMLElement)
      .getByRole("link", { name: "Abrir OS" })
      .getAttribute("href") as string;
    expect(href.startsWith("/dashboard/tickets?ticketId=")).toBe(true);
    expect(href).not.toContain("evil.example/");
    expect(href).toContain(encodeURIComponent('x"&next=//evil.example/'));
  });
});

describe("clicar em 'Abrir OS'", () => {
  it("marca como lida, troca para o espaço da OS e navega para ela", async () => {
    await montarComBaseline();
    await chegar(os({ space: "myfamily" }));

    fireEvent.click(
      within(aviso() as HTMLElement).getByRole("link", { name: "Abrir OS" }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(
      fetchMock.mock.calls.some(
        ([u, init]) =>
          String(u).includes("/api/painel/notificacoes/n-os-1/ler") &&
          (init as RequestInit | undefined)?.method === "POST",
      ),
    ).toBe(true);
    expect(setActiveSpace).toHaveBeenCalledWith("myfamily");
    expect(navigateTo).toHaveBeenCalledWith(
      "/dashboard/tickets?ticketId=tkt-42",
    );
    // A troca de espaço vem ANTES de navegar: a página só abre o que é do
    // espaço ativo.
    expect(vi.mocked(setActiveSpace).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(navigateTo).mock.invocationCallOrder[0],
    );
    // E o aviso some.
    expect(aviso()).not.toBeInTheDocument();
  });

  it("se a troca de espaço falhar, ainda navega — nunca uma tela quebrada", async () => {
    vi.mocked(setActiveSpace).mockRejectedValue(new Error("falhou"));
    await montarComBaseline();
    await chegar(os());

    fireEvent.click(
      within(aviso() as HTMLElement).getByRole("link", { name: "Abrir OS" }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(navigateTo).toHaveBeenCalledWith(
      "/dashboard/tickets?ticketId=tkt-42",
    );
  });

  it("Ctrl/Cmd+clique deixa o navegador abrir em nova aba, sem interceptar", async () => {
    await montarComBaseline();
    await chegar(os());

    fireEvent.click(
      within(aviso() as HTMLElement).getByRole("link", { name: "Abrir OS" }),
      { ctrlKey: true },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(navigateTo).not.toHaveBeenCalled();
    expect(setActiveSpace).not.toHaveBeenCalled();
  });
});

describe("dropdown do sino", () => {
  it("a notificação persistente de OS tem o link 'Abrir OS' direto", async () => {
    await montarComBaseline([os()]);

    fireEvent.click(screen.getByRole("button", { name: "Notificações" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const link = screen.getByRole("link", { name: "Abrir OS" });
    expect(link).toHaveAttribute("href", "/dashboard/tickets?ticketId=tkt-42");
  });

  it("clicar no link do dropdown abre a OS", async () => {
    await montarComBaseline([os()]);
    fireEvent.click(screen.getByRole("button", { name: "Notificações" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.click(screen.getByRole("link", { name: "Abrir OS" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(setActiveSpace).toHaveBeenCalledWith("myfamily");
    expect(navigateTo).toHaveBeenCalledWith(
      "/dashboard/tickets?ticketId=tkt-42",
    );
  });

  it("notificações de outros tipos NÃO ganham o link de OS", async () => {
    await montarComBaseline([
      {
        id: "n-tarefa",
        type: "task.activity_missing",
        title: "Sem atividade registrada",
        message: "Você está há 20 minutos sem uma tarefa em andamento.",
        entityType: null,
        entityId: null,
        readAt: null,
        createdAt: "2026-09-21T14:00:00.000Z",
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Notificações" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(
      screen.queryByRole("link", { name: "Abrir OS" }),
    ).not.toBeInTheDocument();
  });
});
