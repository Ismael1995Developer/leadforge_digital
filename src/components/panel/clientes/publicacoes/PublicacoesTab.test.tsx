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
import { PublicacoesTab } from "./PublicacoesTab";

interface Scenario {
  prontos?: unknown[];
  publicados?: unknown[];
  postiz?: Record<string, unknown> | null;
  jobs?: Record<string, unknown[]>;
}

const fetchMock = vi.fn();

/** Roteia o fetch por URL — o componente busca posts, postiz e status/post. */
function mockScenario(scenario: Scenario) {
  fetchMock.mockImplementation(async (url: unknown) => {
    const href = String(url);
    if (href.includes("/publicacoes")) {
      return {
        ok: true,
        json: async () => ({
          prontos: scenario.prontos ?? [],
          publicados: scenario.publicados ?? [],
        }),
      };
    }
    if (href.includes("/postiz")) {
      return {
        ok: true,
        json: async () => ({ postiz: scenario.postiz ?? null }),
      };
    }
    const match = href.match(/social-publications\/([^/]+)\/status/);
    if (match) {
      return {
        ok: true,
        json: async () => ({ jobs: scenario.jobs?.[match[1]] ?? [] }),
      };
    }
    return { ok: true, json: async () => ({}) };
  });
}

function post(overrides: Record<string, unknown> = {}) {
  return {
    id: "post-1",
    date: "2026-09-15",
    network: "facebook",
    description: "Promoção Dia do Cliente",
    postType: "feed",
    status: "APROVADO",
    channels: ["FACEBOOK"],
    media: [],
    externalId: null,
    publishedAt: null,
    publishError: null,
    ...overrides,
  };
}

function job(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-1",
    channel: "FACEBOOK",
    status: "AGENDADO",
    scheduledAt: "2026-09-15T14:00:00.000Z",
    attempts: 0,
    maxAttempts: 5,
    externalId: null,
    permalinkUrl: null,
    publishedAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastRetryable: null,
    ...overrides,
  };
}

const READY_POSTIZ = {
  provider: "POSTIZ",
  configured: true,
  enabled: true,
  groupName: "Pet Shop",
  entitlement: "ACTIVE",
  globalConfigured: true,
  available: true,
  channels: [
    {
      externalIntegrationId: "fb-a",
      network: "FACEBOOK",
      displayName: "Página Pet Shop",
      connected: true,
      supported: true,
    },
  ],
  selections: {
    FACEBOOK: {
      externalIntegrationId: "fb-a",
      displayName: "Página Pet Shop",
    },
  },
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PublicacoesTab — estados vazios e carregamento", () => {
  it("mostra carregamento antes das respostas", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<PublicacoesTab clientId="client-a" />);

    expect(screen.getByText(/carregando publicações/i)).toBeInTheDocument();
  });

  it("vazio acionável: aponta o Calendário Editorial em vez de frase genérica", async () => {
    mockScenario({ postiz: READY_POSTIZ });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(
        screen.getByText("Nenhuma publicação pronta."),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/aprove um conteúdo no calendário editorial/i),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", {
      name: /ir para calendário editorial/i,
    });
    expect(link).toHaveAttribute(
      "href",
      "/dashboard/clientes/client-a?tab=calendario",
    );
  });

  it("publicados vazio tem mensagem própria", async () => {
    mockScenario({ postiz: READY_POSTIZ });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(
        screen.getByText("Nenhuma publicação concluída ainda."),
      ).toBeInTheDocument(),
    );
  });
});

describe("PublicacoesTab — resumo da fila com dados reais", () => {
  it("conta cada estado a partir dos jobs carregados", async () => {
    mockScenario({
      postiz: READY_POSTIZ,
      prontos: [post({ id: "p1" }), post({ id: "p2" })],
      publicados: [post({ id: "p3" })],
      jobs: {
        p1: [job({ id: "j1", status: "AGENDADO" })],
        p2: [
          job({ id: "j2", status: "PROCESSANDO" }),
          job({
            id: "j3",
            status: "FALHA",
            lastErrorCode: "POSTIZ_OUTCOME_UNKNOWN",
          }),
        ],
        p3: [
          job({ id: "j4", status: "PUBLICADO" }),
          job({ id: "j5", status: "FALHA", lastErrorCode: "POSTIZ_AUTH" }),
        ],
      },
    });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(
        screen.getByLabelText("Resumo da fila de publicação"),
      ).toBeInTheDocument(),
    );

    // Consulta dentro do resumo: "Publicando" também é badge de job.
    const summary = screen.getByLabelText("Resumo da fila de publicação");
    const card = (label: string) => {
      const term = Array.from(summary.querySelectorAll("dt")).find(
        (node) => node.textContent === label,
      );
      return term?.previousElementSibling?.textContent;
    };

    expect(card("Prontos")).toBe("2");
    expect(card("Agendados")).toBe("1");
    expect(card("Publicando")).toBe("1");
    expect(card("Publicados")).toBe("1");
    expect(card("Falhas")).toBe("1");
    expect(card("Incertos")).toBe("1");
  });
});

describe("PublicacoesTab — provider e estado da integração", () => {
  it("cliente pronto: banner com Postiz e a conta de cada rede", async () => {
    mockScenario({ postiz: READY_POSTIZ, prontos: [post()] });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Pronto para publicar")).toBeInTheDocument(),
    );
    expect(screen.getAllByText("Postiz").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Página Pet Shop/).length).toBeGreaterThan(0);
  });

  it("cliente sem configuração: oferece ir para Integrações", async () => {
    mockScenario({
      postiz: { ...READY_POSTIZ, provider: "LEGACY", configured: false },
    });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Sem grupo")).toBeInTheDocument(),
    );
    const link = screen.getByRole("link", { name: /configurar integração/i });
    expect(link).toHaveAttribute(
      "href",
      "/dashboard/clientes/client-a?tab=integracoes",
    );
  });

  it("cliente LEGACY mantém o botão Publicar do fluxo n8n", async () => {
    mockScenario({
      postiz: { ...READY_POSTIZ, provider: "LEGACY", configured: true },
      prontos: [post()],
      jobs: { "post-1": [] },
    });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() => expect(screen.getByText("Legado")).toBeInTheDocument());
    expect(
      screen.getByRole("button", { name: /^publicar$/i }),
    ).toBeInTheDocument();
  });

  it("cliente POSTIZ não mostra o Publicar do legado (evita duplicidade)", async () => {
    mockScenario({
      postiz: READY_POSTIZ,
      prontos: [post()],
      jobs: { "post-1": [job()] },
    });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Pronto para publicar")).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: /^publicar$/i }),
    ).not.toBeInTheDocument();
    // O caminho do Postiz é por canal.
    expect(
      screen.getByRole("button", { name: /publicar agora/i }),
    ).toBeInTheDocument();
  });
});

describe("PublicacoesTab — status por canal", () => {
  it("agendado oferece publicar agora", async () => {
    mockScenario({
      postiz: READY_POSTIZ,
      prontos: [post()],
      jobs: { "post-1": [job({ status: "AGENDADO" })] },
    });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Agendado")).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: /publicar agora/i }),
    ).toBeInTheDocument();
  });

  it("publicado mostra link e nenhuma ação de envio", async () => {
    mockScenario({
      postiz: READY_POSTIZ,
      publicados: [post({ id: "post-1" })],
      jobs: {
        "post-1": [
          job({
            status: "PUBLICADO",
            publishedAt: "2026-09-15T17:00:00.000Z",
            permalinkUrl: "https://facebook.com/post/1",
            externalId: "postiz-123",
          }),
        ],
      },
    });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Publicado")).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("link", { name: /ver publicação/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /publicar agora/i }),
    ).not.toBeInTheDocument();
  });

  it("falha conhecida: mensagem humana e retry", async () => {
    mockScenario({
      postiz: READY_POSTIZ,
      prontos: [post()],
      jobs: {
        "post-1": [
          job({ status: "FALHA", lastErrorCode: "POSTIZ_RATE_LIMIT" }),
        ],
      },
    });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() => expect(screen.getByText("Falha")).toBeInTheDocument());
    expect(screen.getByText(/limite temporário da api/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /tentar novamente/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /verificar publicação/i }),
    ).not.toBeInTheDocument();
  });

  it("resultado incerto: oferece VERIFICAR e nunca retry/publicar", async () => {
    mockScenario({
      postiz: READY_POSTIZ,
      prontos: [post()],
      jobs: {
        "post-1": [
          job({ status: "FALHA", lastErrorCode: "POSTIZ_OUTCOME_UNKNOWN" }),
        ],
      },
    });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Resultado incerto")).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/não foi possível confirmar se a publicação/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /verificar publicação/i }),
    ).toBeInTheDocument();
    // Retry cego jamais é oferecido aqui.
    expect(
      screen.queryByRole("button", { name: /tentar novamente/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /publicar agora/i }),
    ).not.toBeInTheDocument();
  });

  it("botão verificar chama a reconciliação do backend", async () => {
    mockScenario({
      postiz: READY_POSTIZ,
      prontos: [post()],
      jobs: {
        "post-1": [
          job({ status: "FALHA", lastErrorCode: "POSTIZ_OUTCOME_UNKNOWN" }),
        ],
      },
    });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Resultado incerto")).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /verificar publicação/i }),
    );

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url]) => typeof url === "string" && url.includes("/postiz-reconcile"),
      );
      expect(call).toBeDefined();
      expect(call?.[0]).toContain("/social-publications/job-1/");
      expect(call?.[1]?.method).toBe("POST");
    });
  });
});

describe("PublicacoesTab — segurança", () => {
  it("não renderiza id técnico do provider nem credencial", async () => {
    mockScenario({
      postiz: READY_POSTIZ,
      publicados: [post({ id: "post-1" })],
      jobs: {
        "post-1": [
          job({
            status: "PUBLICADO",
            publishedAt: "2026-09-15T17:00:00.000Z",
            externalId: "postiz-post-segredo-123",
          }),
        ],
      },
    });
    const { container } = render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText("Publicado")).toBeInTheDocument(),
    );
    const html = container.innerHTML || "";
    // externalId é detalhe técnico: não aparece na visão normal.
    expect(html).not.toContain("postiz-post-segredo-123");
    expect(html).not.toMatch(/apiKey|authorization|bearer|secret/i);
  });
});

describe("PublicacoesTab — falha de rede não derruba a aba", () => {
  it("fetch que rejeita vira estado visível com recarregar", async () => {
    // Mesmo defeito que existia no IntegracoesTab: sem catch, a exceção
    // escapava do efeito e a aba caía no overlay de erro do Next.
    fetchMock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    render(<PublicacoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(
        screen.getByText(/não foi possível carregar as publicações/i),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: /tentar de novo/i }),
    ).toBeInTheDocument();
  });

  it("recarregar recupera a aba", async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    render(<PublicacoesTab clientId="client-a" />);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /tentar de novo/i }),
      ).toBeInTheDocument(),
    );

    mockScenario({ postiz: READY_POSTIZ });
    fireEvent.click(screen.getByRole("button", { name: /tentar de novo/i }));

    await waitFor(() =>
      expect(
        screen.getByLabelText("Resumo da fila de publicação"),
      ).toBeInTheDocument(),
    );
  });
});
