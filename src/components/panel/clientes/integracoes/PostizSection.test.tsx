// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import { PostizSection } from "./PostizSection";

const TWO_PAGES = [
  {
    externalIntegrationId: "fb-a",
    provider: "facebook",
    network: "FACEBOOK" as const,
    displayName: "Página A",
    connected: true,
    supported: true,
  },
  {
    externalIntegrationId: "fb-b",
    provider: "facebook",
    network: "FACEBOOK" as const,
    displayName: "Página B",
    connected: true,
    supported: true,
  },
];

/** Cliente pronto: contratado, credencial global, grupo vinculado. */
function postiz(overrides: Record<string, unknown> = {}) {
  return {
    provider: "POSTIZ",
    configured: true,
    enabled: true,
    groupName: "Pet Shop",
    entitlement: "ACTIVE",
    globalConfigured: true,
    available: true,
    channels: TWO_PAGES,
    selections: {},
    ...overrides,
  };
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockLoad(dto: Record<string, unknown>) {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ postiz: dto }),
  });
}

/** Abre o painel de configuração (os canais ficam atrás dele). */
async function openConfig() {
  const button = await screen.findByRole("button", {
    name: /configurar canais|vincular cliente/i,
  });
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ groups: [{ id: "group-a", name: "Pet Shop" }] }),
  });
  fireEvent.click(button);
}

describe("PostizSection — estados", () => {
  it("credencial global ausente: acusa infraestrutura e não oferece configurar", async () => {
    mockLoad(postiz({ globalConfigured: false }));
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Postiz indisponível")).toBeInTheDocument(),
    );
    expect(screen.getByText(/POSTIZ_API_KEY/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /configurar canais/i }),
    ).not.toBeInTheDocument();
  });

  it("sem contratação: mostra o recurso necessário e bloqueia a ação", async () => {
    mockLoad(
      postiz({
        entitlement: "INACTIVE",
        provider: "LEGACY",
        configured: false,
        available: false,
        channels: [],
      }),
    );
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Sem contratação")).toBeInTheDocument(),
    );
    expect(screen.getByText(/não contratada/i)).toBeInTheDocument();
    expect(screen.getByText("Contratação necessária")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /configurar canais/i }),
    ).not.toBeInTheDocument();
  });

  it("cliente sem grupo: estado 'Sem grupo' e motor legado", async () => {
    mockLoad(
      postiz({
        provider: "LEGACY",
        configured: false,
        available: false,
        channels: [],
        groupName: null,
      }),
    );
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Sem grupo")).toBeInTheDocument(),
    );
    expect(screen.getByText("Legado (N8N/Meta)")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /vincular cliente/i }),
    ).toBeInTheDocument();
  });

  it("grupo sem canais publicáveis", async () => {
    mockLoad(postiz({ channels: [] }));
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Sem canais")).toBeInTheDocument(),
    );
  });

  it("Postiz fora do ar: mostra a mensagem do provider", async () => {
    mockLoad(
      postiz({
        available: false,
        channels: [],
        error: { status: "AUTH", message: "A credencial Postiz foi recusada." },
      }),
    );
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Postiz indisponível")).toBeInTheDocument(),
    );
    expect(
      screen.getAllByText("A credencial Postiz foi recusada.").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: /testar conexão/i }),
    ).toBeInTheDocument();
  });

  it("cliente pronto: badge de pronto e motor Postiz", async () => {
    mockLoad(
      postiz({
        selections: {
          FACEBOOK: { externalIntegrationId: "fb-a", displayName: "Página A" },
        },
      }),
    );
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Pronto para publicar")).toBeInTheDocument(),
    );
    expect(screen.getByText("Postiz")).toBeInTheDocument();
    expect(screen.getByText("Pet Shop")).toBeInTheDocument();
  });
});

describe("PostizSection — nunca escolhe conta automaticamente", () => {
  it("duas contas e nenhuma escolhida: avisa e nenhum rádio vem marcado", async () => {
    mockLoad(postiz());
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Canais não escolhidos")).toBeInTheDocument(),
    );
    expect(screen.getByText(/2 contas/)).toBeInTheDocument();

    await openConfig();

    const radios = await screen.findAllByRole("radio");
    expect(radios).toHaveLength(2);
    for (const radio of radios) expect(radio).not.toBeChecked();
  });

  it("uma conta só também não marca nada sozinho", async () => {
    mockLoad(postiz({ channels: [TWO_PAGES[0]] }));
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Canais não escolhidos")).toBeInTheDocument(),
    );
    await openConfig();

    expect(await screen.findByRole("radio")).not.toBeChecked();
  });

  it("marca apenas a conta persistida", async () => {
    mockLoad(
      postiz({
        selections: {
          FACEBOOK: { externalIntegrationId: "fb-b", displayName: "Página B" },
        },
      }),
    );
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Pronto para publicar")).toBeInTheDocument(),
    );
    await openConfig();

    const radios = await screen.findAllByRole("radio");
    expect(radios[0]).not.toBeChecked();
    expect(radios[1]).toBeChecked();
  });

  it("escolher uma conta envia channel + integrationId para o backend validar", async () => {
    mockLoad(postiz());
    render(<PostizSection clientId="client-a" />);
    await waitFor(() =>
      expect(screen.getByText("Canais não escolhidos")).toBeInTheDocument(),
    );
    await openConfig();
    const radios = await screen.findAllByRole("radio");

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        selection: { externalIntegrationId: "fb-b", displayName: "Página B" },
      }),
    });
    mockLoad(
      postiz({
        selections: {
          FACEBOOK: { externalIntegrationId: "fb-b", displayName: "Página B" },
        },
      }),
    );

    fireEvent.click(radios[1]);

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url]) => typeof url === "string" && url.endsWith("/postiz/canais"),
      );
      expect(call).toBeDefined();
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        channel: "FACEBOOK",
        externalIntegrationId: "fb-b",
      });
    });
  });

  it("conta desconectada no Postiz não pode ser escolhida", async () => {
    mockLoad(
      postiz({
        channels: [{ ...TWO_PAGES[0], connected: false }],
      }),
    );
    render(<PostizSection clientId="client-a" />);

    // Conta desconectada não é canal utilizável -> estado é "Sem canais".
    await waitFor(() =>
      expect(screen.getByText("Sem canais")).toBeInTheDocument(),
    );
  });
});

describe("PostizSection — segurança e acessibilidade", () => {
  it("nunca renderiza credencial", async () => {
    mockLoad(
      postiz({
        selections: {
          FACEBOOK: { externalIntegrationId: "fb-a", displayName: "Página A" },
        },
      }),
    );
    const { container } = render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Pronto para publicar")).toBeInTheDocument(),
    );
    // O nome da variável de ambiente é legítimo; valor de credencial não.
    const html = (container.innerHTML || "").replace(/POSTIZ_API_KEY/g, "");
    expect(html).not.toMatch(/apiKey|authorization|bearer|secret|token/i);
  });

  it("cada rádio tem rótulo associado", async () => {
    mockLoad(postiz());
    render(<PostizSection clientId="client-a" />);
    await waitFor(() =>
      expect(screen.getByText("Canais não escolhidos")).toBeInTheDocument(),
    );
    await openConfig();

    for (const radio of await screen.findAllByRole("radio")) {
      expect(radio.closest("label")).not.toBeNull();
    }
  });

  it("mostra estado de carregamento antes da resposta", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<PostizSection clientId="client-a" />);

    expect(
      screen.getByText(/carregando publicação em redes sociais/i),
    ).toBeInTheDocument();
  });

  it("falha ao carregar mostra erro acionável, não tela vazia", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    render(<PostizSection clientId="client-a" />);

    await waitFor(() =>
      expect(
        screen.getByText(/não foi possível carregar o estado/i),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: /tentar de novo/i }),
    ).toBeInTheDocument();
  });
});
