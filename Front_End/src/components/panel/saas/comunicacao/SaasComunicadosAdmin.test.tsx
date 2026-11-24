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
import { SaasComunicadosAdmin } from "./SaasComunicadosAdmin";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const item = (id: string, title: string, state: string) => ({
  id,
  kind: "NOTICE",
  category: "SYSTEM",
  title,
  body: "Texto do aviso",
  href: null,
  products: [],
  packages: [],
  organizationIds: [],
  startsAt: "2026-12-10T12:00:00.000Z",
  endsAt: null,
  priority: 0,
  critical: false,
  sendEmail: false,
  state,
  delivered: 3,
});

function mockApi(items: unknown[]) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: init?.body as string | undefined,
      });
      if (!init?.method || init.method === "GET") {
        return { ok: true, json: async () => ({ items }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    }),
  );
  return calls;
}

describe("SaasComunicadosAdmin", () => {
  it("lista com estado e mostra só as ações do estado", async () => {
    mockApi([item("c1", "Rascunho A", "DRAFT"), item("c2", "No ar B", "LIVE")]);
    render(<SaasComunicadosAdmin />);
    expect(await screen.findByText("Rascunho A")).toBeInTheDocument();
    expect(screen.getByText("Publicar")).toBeInTheDocument();
    expect(screen.getByText("Excluir")).toBeInTheDocument();
    expect(screen.getByText("Cancelar")).toBeInTheDocument();
    expect(screen.getAllByText(/entregue a 3/i)).toHaveLength(2);
  });

  it("publica pelo endpoint do comunicado", async () => {
    const calls = mockApi([item("c1", "Rascunho A", "DRAFT")]);
    render(<SaasComunicadosAdmin />);
    fireEvent.click(await screen.findByText("Publicar"));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.url === "/api/painel/saas/comunicados/c1/publicar",
        ),
      ).toBe(true),
    );
  });

  it("só salva com título e texto, e envia o público marcado", async () => {
    const calls = mockApi([]);
    render(<SaasComunicadosAdmin />);
    const salvar = await screen.findByText("Salvar como rascunho");
    expect(salvar).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Título/), {
      target: { value: "Manutenção" },
    });
    fireEvent.change(screen.getByLabelText(/Texto/), {
      target: { value: "Janela das 2h" },
    });
    fireEvent.click(screen.getByLabelText("LegisPro"));
    expect(salvar).not.toBeDisabled();
    fireEvent.click(salvar);
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST")).toBe(true),
    );
    const post = calls.find((c) => c.method === "POST")!;
    const body = JSON.parse(post.body ?? "{}");
    expect(body).toMatchObject({
      title: "Manutenção",
      products: ["erp_juridico"],
      packages: [],
      href: null,
    });
  });
});
