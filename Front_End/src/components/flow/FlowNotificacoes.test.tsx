// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { FlowNotificacoes } from "./FlowNotificacoes";
import { FlowNotificationBell, bellLabel } from "./FlowNotificationBell";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const notif = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  category: "UPDATES",
  critical: false,
  priority: 0,
  title: `Aviso ${id}`,
  body: "Corpo",
  href: null,
  createdAt: "2026-12-10T12:00:00.000Z",
  readAt: null,
  archivedAt: null,
  ...over,
});

const prefs = [
  { category: "SYSTEM", enabled: true, locked: true },
  { category: "PROMOTIONS", enabled: false, locked: false },
];

function mockApi(items: unknown[]) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body as string | undefined });
      const json = url.includes("/preferencias")
        ? { items: prefs }
        : url.includes("/contagem")
          ? { unread: 12 }
          : { items };
      return { ok: true, status: 200, json: async () => json };
    }),
  );
  return calls;
}

describe("sino", () => {
  it("limita o número em 9+", () => {
    expect(bellLabel(3)).toBe("3");
    expect(bellLabel(10)).toBe("9+");
  });

  it("mostra a contagem e descreve para leitor de tela", async () => {
    mockApi([]);
    render(<FlowNotificationBell />);
    const link = await screen.findByRole("link", {
      name: "Notificações, 12 não lidas",
    });
    expect(link).toHaveAttribute("href", "/flow/notificacoes");
    expect(screen.getByText("9+")).toBeInTheDocument();
  });
});

describe("central de notificações", () => {
  it("lista, marca como lida e arquiva pelo endpoint da notificação", async () => {
    const calls = mockApi([notif("n1"), notif("n2", { readAt: "2026-12-10" })]);
    render(<FlowNotificacoes />);
    expect(await screen.findByText("Aviso n1")).toBeInTheDocument();
    // Só a não lida oferece "Marcar como lida".
    expect(screen.getAllByText("Marcar como lida")).toHaveLength(1);
    fireEvent.click(screen.getByText("Marcar como lida"));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.url === "/api/flow/notificacoes/n1" &&
            c.body === JSON.stringify({ acao: "ler" }),
        ),
      ).toBe(true),
    );
    // O botão fica desabilitado enquanto a ação anterior recarrega a lista:
    // esperar liberar, senão o clique se perde quando o CI está lento.
    await waitFor(() =>
      expect(screen.getAllByText("Arquivar")[0]).toBeEnabled(),
    );
    fireEvent.click(screen.getAllByText("Arquivar")[0]!);
    await waitFor(() =>
      expect(
        calls.some((c) => c.body === JSON.stringify({ acao: "arquivar" })),
      ).toBe(true),
    );
  });

  it("filtra por categoria e por arquivadas na consulta", async () => {
    const calls = mockApi([notif("n1")]);
    render(<FlowNotificacoes />);
    await screen.findByText("Aviso n1");
    fireEvent.click(screen.getByRole("button", { name: "Suporte" }));
    await waitFor(() =>
      expect(calls.some((c) => c.url.includes("categoria=SUPPORT"))).toBe(true),
    );
    fireEvent.click(screen.getByLabelText("Ver arquivadas"));
    await waitFor(() =>
      expect(calls.some((c) => c.url.includes("arquivadas=1"))).toBe(true),
    );
  });

  it("ler todas e preferências travadas", async () => {
    const calls = mockApi([notif("n1")]);
    render(<FlowNotificacoes />);
    await screen.findByText("Aviso n1");
    fireEvent.click(screen.getByText("Marcar todas como lidas"));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" && c.url === "/api/flow/notificacoes/ler-todas",
        ),
      ).toBe(true),
    );
    const sistema = await screen.findByLabelText(/Sistema/);
    expect(sistema).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Promoções"));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PUT" &&
            c.body ===
              JSON.stringify({ category: "PROMOTIONS", enabled: true }),
        ),
      ).toBe(true),
    );
  });

  it("estado vazio explica o que aparece aqui", async () => {
    mockApi([]);
    render(<FlowNotificacoes />);
    expect(
      await screen.findByText("Nenhuma notificação por aqui."),
    ).toBeInTheDocument();
  });
});
