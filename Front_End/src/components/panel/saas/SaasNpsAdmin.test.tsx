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
import { SaasNpsAdmin, npsText } from "./SaasNpsAdmin";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const report = (over: Record<string, unknown> = {}) => ({
  period: { from: "2026-01-01", to: "2026-12-31" },
  total: 5,
  nps: 0,
  promoters: 2,
  passives: 1,
  detractors: 2,
  monthly: [{ month: "2026-03", total: 2, nps: 100 }],
  byPackage: [],
  byProduct: [],
  truncated: false,
  ...over,
});

function mockApi(r = report()) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: init?.body as string | undefined,
      });
      if (url.includes("/comentarios")) {
        return {
          ok: true,
          json: async () => ({
            total: 1,
            items: [
              {
                id: "c1",
                score: 3,
                category: "detractor",
                comment: "Está lento",
                createdAt: "2026-04-15T12:00:00Z",
                productKey: "erp_juridico",
                packageCode: null,
                organizationName: "Escritório X",
              },
            ],
          }),
        };
      }
      if (init?.method === "PATCH") {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return {
        ok: true,
        json: async () => ({
          report: r,
          surveys: [
            {
              id: "s1",
              productKey: "erp_juridico",
              kind: "NPS",
              trigger: "QUARTERLY",
              question: "De 0 a 10, o quanto você recomendaria?",
              minDaysBetween: 90,
              active: true,
            },
          ],
        }),
      };
    }),
  );
  return calls;
}

describe("SaasNpsAdmin", () => {
  it("sem respostas mostra 'Sem dados', nunca zero", () => {
    expect(npsText(null)).toBe("Sem dados");
    expect(npsText(0)).toBe("0");
  });

  it("mostra o NPS, a distribuição, o comentário e a pesquisa configurada", async () => {
    mockApi();
    render(<SaasNpsAdmin />);
    expect(await screen.findByText("Está lento")).toBeInTheDocument();
    expect(screen.getByText("Promotores")).toBeInTheDocument();
    expect(screen.getByText("2026-03")).toBeInTheDocument();
    expect(screen.getByText(/Detrator · 3/)).toBeInTheDocument();
    expect(screen.getByText(/Trimestral/)).toBeInTheDocument();
  });

  it("sem dados no filtro: mensagem clara", async () => {
    mockApi(report({ total: 0, nps: null, monthly: [] }));
    render(<SaasNpsAdmin />);
    expect(await screen.findByText("Sem dados")).toBeInTheDocument();
    expect(
      screen.getByText("Nenhuma resposta neste filtro."),
    ).toBeInTheDocument();
  });

  it("filtros viram parâmetros e a exportação é anônima por padrão", async () => {
    const calls = mockApi();
    render(<SaasNpsAdmin />);
    await screen.findByText("Está lento");
    fireEvent.change(screen.getByLabelText("Plano"), {
      target: { value: "plus" },
    });
    await waitFor(() =>
      expect(calls.some((c) => c.url.includes("plano=plus"))).toBe(true),
    );
    const csv = screen.getByText("Baixar CSV") as HTMLAnchorElement;
    expect(csv.getAttribute("href")).toContain("formato=csv");
    expect(csv.getAttribute("href")).not.toContain("identificar");
    fireEvent.click(screen.getByLabelText(/Incluir organização e pessoa/));
    expect(
      (screen.getByText("Baixar CSV") as HTMLAnchorElement).getAttribute(
        "href",
      ),
    ).toContain("identificar=1");
  });

  it("desativar a pesquisa envia só o campo alterado", async () => {
    const calls = mockApi();
    render(<SaasNpsAdmin />);
    await screen.findByText("Está lento");
    fireEvent.click(screen.getByLabelText("Ativa"));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PATCH" &&
            c.url.endsWith("/s1") &&
            c.body === JSON.stringify({ active: false }),
        ),
      ).toBe(true),
    );
  });
});
