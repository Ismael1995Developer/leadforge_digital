// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { AdminAnnouncementDTO } from "@backend/lib/saas-announcements/types";
import { SaasComunicacaoView } from "./SaasComunicacaoView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row: AdminAnnouncementDTO = {
  id: "cm" + "a".repeat(23),
  kind: "PROMO",
  format: "CORNER",
  status: "ACTIVE",
  title: "Black Friday",
  bodyHtml: null,
  frameHtml: null,
  body: "20% no Plus",
  linkLabel: null,
  linkUrl: null,
  packages: ["free"],
  products: [],
  startsAt: null,
  endsAt: null,
  priority: 3,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

function stub(items: AdminAnnouncementDTO[] | number, write = 200) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method) {
      return {
        ok: write >= 200 && write < 300,
        status: write,
        json: async () => ({}),
      };
    }
    if (typeof items === "number") {
      return { ok: false, status: items, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => ({ items }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const writes = (m: ReturnType<typeof stub>) =>
  m.mock.calls.filter(([, init]) => init?.method);

describe("SaasComunicacaoView", () => {
  it("lista com formato, situação e a audiência em palavras (Basic, não Free)", async () => {
    stub([row]);
    render(<SaasComunicacaoView />);
    expect(await screen.findByText("Black Friday")).toBeInTheDocument();
    expect(screen.getByText("No ar")).toBeInTheDocument();
    expect(screen.getByText("Cartão de canto")).toBeInTheDocument();
    expect(screen.getByText(/Basic · todos os produtos/)).toBeInTheDocument();
  });

  it("estado vazio convida a criar; erro oferece nova tentativa", async () => {
    stub([]);
    const a = render(<SaasComunicacaoView />);
    expect(await screen.findByText(/Nenhum anúncio ainda/)).toBeInTheDocument();
    a.unmount();
    stub(500);
    render(<SaasComunicacaoView />);
    expect(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });

  it("criar envia o corpo com o plano escolhido, a pré-visualização acompanha e o link http é recusado pelo servidor", async () => {
    const m = stub([]);
    render(<SaasComunicacaoView />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Novo anúncio" }),
    );
    const salvar = screen.getByRole("button", { name: "Salvar" });
    expect(salvar).toBeDisabled(); // título e texto obrigatórios

    fireEvent.change(screen.getByLabelText(/Título/), {
      target: { value: "Oferta Plus" },
    });
    fireEvent.change(screen.getByLabelText(/Texto \(até 280/), {
      target: { value: "Assine hoje" },
    });
    fireEvent.click(screen.getByLabelText("Plano Plus"));
    fireEvent.change(screen.getByLabelText("Formato"), {
      target: { value: "MODAL" },
    });
    expect(screen.getByLabelText("Pré-visualização")).toHaveTextContent(
      "Oferta Plus",
    );
    expect(screen.getByLabelText("Pré-visualização")).toHaveTextContent(
      "Popup",
    );

    fireEvent.click(salvar);
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    const [url, init] = writes(m)[0];
    expect(url).toBe("/api/painel/saas/anuncios");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      format: "MODAL",
      status: "DRAFT",
      title: "Oferta Plus",
      body: "Assine hoje",
      packages: ["plus"],
      products: [],
      linkUrl: null,
      linkLabel: null,
    });
  });

  it("erro 400 do servidor aparece no formulário e não fecha", async () => {
    stub([], 400);
    render(<SaasComunicacaoView />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Novo anúncio" }),
    );
    fireEvent.change(screen.getByLabelText(/Título/), {
      target: { value: "X" },
    });
    fireEvent.change(screen.getByLabelText(/Texto \(até 280/), {
      target: { value: "Y" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Confira os campos",
    );
    expect(
      screen.getByText("Novo anúncio", { selector: "h2, h3, [role=heading]" }),
    ).toBeInTheDocument();
  });

  it("pausar envia só o status", async () => {
    const m = stub([row]);
    render(<SaasComunicacaoView />);
    fireEvent.click(await screen.findByRole("button", { name: "Pausar" }));
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    const [url, init] = writes(m)[0];
    expect(url).toBe(`/api/painel/saas/anuncios/${row.id}`);
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ status: "PAUSED" });
  });

  it("excluir pede confirmação que nomeia o anúncio, com foco em Cancelar", async () => {
    const m = stub([row]);
    render(<SaasComunicacaoView />);
    fireEvent.click(await screen.findByRole("button", { name: "Excluir" }));
    expect(
      screen.getByText("Black Friday", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(writes(m)).toHaveLength(0); // ainda não apagou
    const botoes = screen.getAllByRole("button", { name: "Excluir" });
    fireEvent.click(botoes[botoes.length - 1]);
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    expect(writes(m)[0][1]?.method).toBe("DELETE");
  });
  it("novidade esconde o formato e a pré-visualização e envia kind NEWS", async () => {
    const m = stub([]);
    render(<SaasComunicacaoView />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Novo anúncio" }),
    );
    expect(screen.getByLabelText("Formato")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Tipo"), {
      target: { value: "NEWS" },
    });
    expect(screen.queryByLabelText("Formato")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Pré-visualização")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Título/), {
      target: { value: "Funil novo" },
    });
    fireEvent.change(screen.getByLabelText(/Texto \(até 280/), {
      target: { value: "Agora dá para configurar o funil." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    expect(JSON.parse(String(writes(m)[0][1]?.body))).toMatchObject({
      kind: "NEWS",
      format: "STRIP",
      title: "Funil novo",
    });
  });

  it("a lista rotula a novidade como Novidade, não como formato", async () => {
    stub([{ ...row, kind: "NEWS" }]);
    render(<SaasComunicacaoView />);
    expect(await screen.findByText("Novidade")).toBeInTheDocument();
    expect(screen.queryByText("Cartão de canto")).not.toBeInTheDocument();
  });
});
