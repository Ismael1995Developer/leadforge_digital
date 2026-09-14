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
import { IntegracoesTab } from "./IntegracoesTab";

const fetchMock = vi.fn();

/** Estado do Postiz: a aba renderiza PostizSection, que busca por conta. */
const POSTIZ_LEGACY = {
  provider: "LEGACY",
  configured: false,
  enabled: false,
  groupName: null,
  entitlement: "ACTIVE",
  globalConfigured: false,
  available: false,
  channels: [],
  selections: {},
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * `ok: true` para as duas rotas que a aba carrega. `integracoesResponse`
 * permite simular falha só na de integrações.
 */
function mockRoutes(options: {
  integracoes?: "ok" | "network-error" | "http-error";
  rows?: unknown[];
}) {
  fetchMock.mockImplementation(async (url: unknown, init?: RequestInit) => {
    const href = String(url);
    if (href.includes("/postiz")) {
      return { ok: true, json: async () => ({ postiz: POSTIZ_LEGACY }) };
    }
    if (href.includes("/integracoes")) {
      const mode = options.integracoes ?? "ok";
      // Só a carga inicial (GET) segue o modo; PUT/DELETE/POST têm seus casos.
      if (!init?.method || init.method === "GET") {
        if (mode === "network-error") throw new TypeError("Failed to fetch");
        if (mode === "http-error") return { ok: false, json: async () => ({}) };
        return {
          ok: true,
          json: async () => ({ integrations: options.rows ?? [] }),
        };
      }
      throw new TypeError("Failed to fetch");
    }
    return { ok: true, json: async () => ({}) };
  });
}

describe("IntegracoesTab — falha de rede não derruba a aba", () => {
  it("fetch que rejeita (Failed to fetch) vira estado visível com recarregar", async () => {
    // Antes da correção isto virava exceção não tratada dentro do useEffect e
    // a aba inteira caía no overlay de erro do Next.
    mockRoutes({ integracoes: "network-error" });
    render(<IntegracoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(
        screen.getByText(/não foi possível carregar as integrações/i),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText(/sem resposta do servidor/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /tentar de novo/i }),
    ).toBeInTheDocument();
  });

  it("resposta HTTP de erro também cai no mesmo estado, não em cards vazios", async () => {
    mockRoutes({ integracoes: "http-error" });
    render(<IntegracoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(
        screen.getByText(/não foi possível carregar as integrações/i),
      ).toBeInTheDocument(),
    );
  });

  it("botão recarregar refaz a busca e recupera a aba", async () => {
    mockRoutes({ integracoes: "network-error" });
    render(<IntegracoesTab clientId="client-a" />);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /tentar de novo/i }),
      ).toBeInTheDocument(),
    );

    mockRoutes({ integracoes: "ok", rows: [] });
    fireEvent.click(screen.getByRole("button", { name: /tentar de novo/i }));

    await waitFor(() =>
      expect(screen.getByText(/cadastre o identificador/i)).toBeInTheDocument(),
    );
    expect(
      screen.queryByText(/não foi possível carregar as integrações/i),
    ).not.toBeInTheDocument();
  });

  it("falha de rede ao salvar mostra aviso em vez de não fazer nada", async () => {
    mockRoutes({ integracoes: "ok", rows: [] });
    render(<IntegracoesTab clientId="client-a" />);
    await waitFor(() =>
      expect(screen.getByText(/cadastre o identificador/i)).toBeInTheDocument(),
    );

    // Qualquer Salvar: o mock faz PUT/DELETE/POST rejeitarem.
    fireEvent.click(screen.getAllByRole("button", { name: /^salvar$/i })[0]);

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        /sem resposta do servidor/i,
      ),
    );
  });

  it("carrega normalmente quando o servidor responde", async () => {
    mockRoutes({ integracoes: "ok", rows: [] });
    render(<IntegracoesTab clientId="client-a" />);

    await waitFor(() =>
      expect(screen.getByText(/cadastre o identificador/i)).toBeInTheDocument(),
    );
    expect(
      screen.queryByText(/não foi possível carregar as integrações/i),
    ).not.toBeInTheDocument();
    // Postiz continua sendo renderizado como bloco próprio (carga assíncrona).
    await waitFor(() =>
      expect(
        screen.getByText("Publicação em redes sociais"),
      ).toBeInTheDocument(),
    );
  });
});
