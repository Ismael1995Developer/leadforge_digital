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

  it("convite em lote só marca; o e-mail é um segundo clique, com confirmação", async () => {
    const calls = mockApi();
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<SaasListaEsperaAdmin />);
    fireEvent.click(await screen.findByText("Ver inscritos"));
    expect(await screen.findByText("maria@exemplo.test")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Registrar convite em lote"));
    expect(
      await screen.findByText(/2 pessoa\(s\) marcada\(s\) como convidada\(s\)/),
    ).toHaveTextContent("O e-mail só sai quando você clicar");
    expect(
      calls.some(
        (c) => c.method === "POST" && c.body === JSON.stringify({ limit: 20 }),
      ),
    ).toBe(true);

    // Recusar a confirmação não envia nada.
    fireEvent.click(screen.getByText("Enviar e-mails do convite"));
    expect(calls.some((c) => c.url.endsWith("/enviar-emails"))).toBe(false);
    confirmar.mockReturnValue(true);
    fireEvent.click(screen.getByText("Enviar e-mails do convite"));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" && c.url.endsWith("/lotes/b1/enviar-emails"),
        ),
      ).toBe(true),
    );
  });

  it("o botão de texto sugerido preenche finalidade e aceite", async () => {
    mockApi();
    render(<SaasListaEsperaAdmin />);
    fireEvent.click(
      await screen.findByText(/Usar texto sugerido \(finalidade e aceite\)/),
    );
    expect(
      (
        screen.getByLabelText(/Finalidade/) as
          | HTMLTextAreaElement
          | HTMLInputElement
      ).value,
    ).toMatch(/avisar você quando as vagas/);
    expect(
      (screen.getByLabelText("Texto do aceite") as HTMLTextAreaElement).value,
    ).toMatch(/3 meses/);
  });

  it("salva os sites autorizados a incorporar", async () => {
    const calls = mockApi();
    render(<SaasListaEsperaAdmin />);
    fireEvent.click(await screen.findByText("Ver inscritos"));
    fireEvent.change(
      await screen.findByLabelText("Sites autorizados a incorporar"),
      { target: { value: "https://a.com.br\nhttps://b.com.br" } },
    );
    fireEvent.click(screen.getByText("Salvar sites"));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PATCH" &&
            c.body ===
              JSON.stringify({
                embedOrigins: ["https://a.com.br", "https://b.com.br"],
              }),
        ),
      ).toBe(true),
    );
  });

  it("só salva com os campos obrigatórios", async () => {
    mockApi();
    render(<SaasListaEsperaAdmin />);
    await screen.findByText("Módulo novo");
    expect(screen.getByText("Criar como rascunho")).toBeDisabled();
  });
});
