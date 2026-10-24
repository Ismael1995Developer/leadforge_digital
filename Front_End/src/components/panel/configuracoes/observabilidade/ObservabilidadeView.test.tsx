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
import { ObservabilidadeView } from "./ObservabilidadeView";
import type {
  TechnicalLogListResult,
  TechnicalLogListItem,
  TechnicalLogDetail,
} from "@backend/lib/observability/types";

function emptyResult(
  overrides: Partial<TechnicalLogListResult> = {},
): TechnicalLogListResult {
  return {
    logs: [],
    total: 0,
    page: 1,
    pageSize: 20,
    counters: { critical: 0, error: 0, warn: 0, total: 0 },
    ...overrides,
  };
}

function logItem(
  overrides: Partial<TechnicalLogListItem> = {},
): TechnicalLogListItem {
  return {
    id: "log-1",
    level: "ERROR",
    scope: "api",
    action: "unhandled-error",
    message: "falha ao processar pagamento",
    errorName: "Error",
    requestId: "req-abcdef123456",
    path: "/api/painel/leads",
    method: "GET",
    statusCode: 500,
    tenantId: null,
    space: null,
    userId: null,
    createdAt: "2026-08-18T12:00:00.000Z",
    ...overrides,
  };
}

function logDetail(
  overrides: Partial<TechnicalLogDetail> = {},
): TechnicalLogDetail {
  return {
    ...logItem(),
    sanitizedStack:
      "Error: falha ao processar pagamento\n    at x (/app/x.ts:1:1)",
    metadata: { note: "detalhe extra" },
    ...overrides,
  };
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

afterEach(() => {
  // Este projeto não tem setupFiles registrando o cleanup automático do
  // Testing Library pro vitest (nenhum outro *.test.tsx existia antes desta
  // fase) — sem isto, cada `render()` empilha no `document.body` do teste
  // anterior e as queries por texto passam a bater em múltiplos elementos.
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ObservabilidadeView — estados de carregamento", () => {
  it("mostra 'Carregando...' e depois a tabela quando a busca resolve", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => emptyResult({ logs: [logItem()], total: 1 }),
    });

    render(<ObservabilidadeView />);
    expect(screen.getByText("Carregando...")).toBeInTheDocument();

    await waitFor(() =>
      expect(
        screen.getByText("falha ao processar pagamento"),
      ).toBeInTheDocument(),
    );
  });

  it("empty state quando a listagem vem vazia", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => emptyResult() });
    render(<ObservabilidadeView />);

    await waitFor(() =>
      expect(
        screen.getByText("Nenhum log encontrado para os filtros selecionados."),
      ).toBeInTheDocument(),
    );
  });

  it("estado de erro com botão de tentar novamente, que refaz a busca", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    render(<ObservabilidadeView />);

    await waitFor(() =>
      expect(
        screen.getByText("Não foi possível carregar os logs."),
      ).toBeInTheDocument(),
    );

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => emptyResult({ logs: [logItem()], total: 1 }),
    });
    fireEvent.click(screen.getByText("Tentar novamente"));

    await waitFor(() =>
      expect(
        screen.getByText("falha ao processar pagamento"),
      ).toBeInTheDocument(),
    );
  });
});

describe("ObservabilidadeView — filtros geram a query correta", () => {
  it("digitar no campo scope dispara uma nova busca com scope na query (debounced)", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => emptyResult() });
    render(<ObservabilidadeView />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByPlaceholderText("ex.: api, next, cron"), {
      target: { value: "whatsapp.sync" },
    });

    await waitFor(
      () => {
        const lastUrl = fetchMock.mock.calls.at(-1)?.[0] as string;
        expect(lastUrl).toContain("scope=whatsapp.sync");
      },
      { timeout: 1000 },
    );
  });

  it("botão 'Limpar filtros' volta scope/level/message ao estado inicial", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => emptyResult() });
    render(<ObservabilidadeView />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByPlaceholderText("ex.: api, next, cron"), {
      target: { value: "cron" },
    });
    await waitFor(() => {
      const lastUrl = fetchMock.mock.calls.at(-1)?.[0] as string;
      expect(lastUrl).toContain("scope=cron");
    });

    fireEvent.click(screen.getByText("Limpar filtros"));

    await waitFor(() => {
      const lastUrl = fetchMock.mock.calls.at(-1)?.[0] as string;
      expect(lastUrl).not.toContain("scope=");
    });
  });

  it("clicar no card CRITICAL aplica level=CRITICAL na query", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => emptyResult() });
    render(<ObservabilidadeView />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    // O card CRITICAL tem dois nós de texto "CRITICAL" (o rótulo e o badge
    // dentro dele) — o botão em si (role="button") é o alvo inequívoco.
    fireEvent.click(screen.getByRole("button", { name: /CRITICAL/ }));

    await waitFor(() => {
      const lastUrl = fetchMock.mock.calls.at(-1)?.[0] as string;
      expect(lastUrl).toContain("level=CRITICAL");
    });
  });
});

describe("ObservabilidadeView — detalhe e copiar requestId", () => {
  it("clicar em 'Ver detalhes' abre o modal e busca o detalhe completo", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/logs/log-1")) {
        return { ok: true, json: async () => ({ log: logDetail() }) };
      }
      return {
        ok: true,
        json: async () => emptyResult({ logs: [logItem()], total: 1 }),
      };
    });

    render(<ObservabilidadeView />);
    await waitFor(() => screen.getByText("Ver detalhes"));
    fireEvent.click(screen.getByText("Ver detalhes"));

    await waitFor(() =>
      expect(
        screen.getByText("Error: falha ao processar pagamento", {
          exact: false,
        }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText(/detalhe extra/)).toBeInTheDocument();
  });

  it("copiar requestId chama navigator.clipboard.writeText com o valor completo", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => emptyResult({ logs: [logItem()], total: 1 }),
    });
    render(<ObservabilidadeView />);

    await waitFor(() => screen.getByTitle("Copiar requestId"));
    fireEvent.click(screen.getByTitle("Copiar requestId"));

    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "req-abcdef123456",
      ),
    );
  });
});
