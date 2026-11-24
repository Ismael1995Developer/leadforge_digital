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
import { SaasListaEsperaAdmin } from "./SaasListaEsperaAdmin";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const lista = {
  id: "l1",
  productKey: "erp_juridico",
  slug: "modulo-novo",
  campaign: "c",
  title: "Módulo novo",
  status: "DRAFT",
  consentVersion: 1,
  interests: [],
  capacity: null,
  counts: { subscribed: 3, invited: 1, converted: 0, unsubscribed: 2 },
};

function mockApi() {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body as string | undefined });
      if (url.endsWith("/inscritos") || url.includes("/inscritos?")) {
        return {
          ok: true,
          json: async () => ({
            total: 1,
            items: [
              {
                id: "e1",
                name: "Maria",
                email: "maria@exemplo.test",
                interest: null,
                status: "SUBSCRIBED",
                createdAt: "2026-12-01T10:00:00Z",
                invitedAt: null,
              },
            ],
          }),
        };
      }
      if (url.endsWith("/convidar")) {
        return { ok: true, json: async () => ({ batchId: "b1", invited: 2 }) };
      }
      if (method !== "GET")
        return { ok: true, json: async () => ({ ok: true }) };
      return { ok: true, json: async () => ({ items: [lista] }) };
    }),
  );
  return calls;
}

describe("SaasListaEsperaAdmin", () => {
  it("mostra a lista com contagens e só oferece Abrir em rascunho", async () => {
    mockApi();
    render(<SaasListaEsperaAdmin />);
    expect(await screen.findByText("Módulo novo")).toBeInTheDocument();
    expect(screen.getByText(/3 inscrito\(s\)/)).toBeInTheDocument();
    expect(screen.getByText("Abrir")).toBeInTheDocument();
    expect(screen.queryByText("Fechar")).toBeNull();
  });

  it("abre a lista pelo PATCH com só o campo status", async () => {
    const calls = mockApi();
    render(<SaasListaEsperaAdmin />);
    fireEvent.click(await screen.findByText("Abrir"));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PATCH" &&
            c.url.endsWith("/l1") &&
            c.body === JSON.stringify({ status: "OPEN" }),
        ),
      ).toBe(true),
    );
  });

  it("convite em lote avisa que nenhum e-mail foi enviado", async () => {
    const calls = mockApi();
    render(<SaasListaEsperaAdmin />);
    fireEvent.click(await screen.findByText("Ver inscritos"));
    expect(await screen.findByText("maria@exemplo.test")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Registrar convite em lote"));
    expect(
      await screen.findByText(/2 pessoa\(s\) marcada\(s\) como convidada\(s\)/),
    ).toHaveTextContent("Nenhum e-mail foi enviado");
    expect(
      calls.some(
        (c) => c.method === "POST" && c.body === JSON.stringify({ limit: 20 }),
      ),
    ).toBe(true);
  });

  it("só salva com os campos obrigatórios", async () => {
    mockApi();
    render(<SaasListaEsperaAdmin />);
    await screen.findByText("Módulo novo");
    expect(screen.getByText("Criar como rascunho")).toBeDisabled();
  });
});
