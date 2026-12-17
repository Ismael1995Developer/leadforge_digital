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
  imageUrl: null,
  couponCode: null,
  placements: [],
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

  it("criar envia o código com o plano escolhido, sem texto nem link, e a pré-visualização desenha o código", async () => {
    const m = stub([]);
    render(<SaasComunicacaoView />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Novo anúncio" }),
    );
    const salvar = screen.getByRole("button", { name: "Salvar" });
    expect(salvar).toBeDisabled(); // nome e código obrigatórios
    // Anúncio é só em código: sem campo de texto nem de link.
    expect(screen.queryByLabelText(/Texto \(até 280/)).toBeNull();
    expect(screen.queryByLabelText(/Endereço do link/)).toBeNull();

    fireEvent.change(screen.getByLabelText(/Nome do anúncio/), {
      target: { value: "Oferta Plus" },
    });
    expect(salvar).toBeDisabled(); // falta o código
    fireEvent.change(screen.getByLabelText(/Código do anúncio/), {
      target: { value: "<p>Assine hoje</p>" },
    });
    fireEvent.click(screen.getByLabelText("Plano Plus"));
    fireEvent.change(screen.getByLabelText("Formato"), {
      target: { value: "MODAL" },
    });
    const preview = screen.getByLabelText("Pré-visualização");
    expect(preview).toHaveTextContent("Popup");
    expect(
      preview.querySelector('iframe[title="Pré-visualização do anúncio"]'),
    ).toHaveAttribute("srcdoc", expect.stringContaining("Assine hoje"));

    fireEvent.click(salvar);
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    const [url, init] = writes(m)[0];
    expect(url).toBe("/api/painel/saas/anuncios");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      format: "MODAL",
      status: "DRAFT",
      title: "Oferta Plus",
      body: "",
      bodyHtml: "<p>Assine hoje</p>",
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
    fireEvent.change(screen.getByLabelText(/Nome do anúncio/), {
      target: { value: "X" },
    });
    fireEvent.change(screen.getByLabelText(/Código do anúncio/), {
      target: { value: "<p>Y</p>" },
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

describe("SaasComunicacaoView: escopo, posições, cupom e imagem (Feature-038.4)", () => {
  const news: AdminAnnouncementDTO = {
    ...row,
    id: "cm" + "b".repeat(23),
    kind: "NEWS",
    title: "Agenda nova",
  };

  it("escopo 'anuncios' mostra só promoções; 'novidades' só novidades", async () => {
    stub([row, news]);
    const a = render(<SaasComunicacaoView scope="anuncios" />);
    expect(await screen.findByText("Black Friday")).toBeInTheDocument();
    expect(screen.queryByText("Agenda nova")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Novo anúncio" }),
    ).toBeInTheDocument();
    a.unmount();
    stub([row, news]);
    render(<SaasComunicacaoView scope="novidades" />);
    expect(await screen.findByText("Agenda nova")).toBeInTheDocument();
    expect(screen.queryByText("Black Friday")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Nova novidade" }),
    ).toBeInTheDocument();
  });

  it("o anúncio novo vai com posições e cupom; novidade nunca leva posição nem cupom", async () => {
    const m = stub([]);
    render(<SaasComunicacaoView scope="anuncios" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Novo anúncio" }),
    );
    fireEvent.change(screen.getByLabelText(/Nome do anúncio/), {
      target: { value: "Oferta" },
    });
    fireEvent.change(screen.getByLabelText(/Código do anúncio/), {
      target: { value: "<p>Texto</p>" },
    });
    fireEvent.click(screen.getByLabelText("Landing"));
    fireEvent.click(screen.getByLabelText("Página de planos"));
    fireEvent.change(screen.getByLabelText(/Cupom promovido/), {
      target: { value: "bf2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    const body = JSON.parse(String(writes(m)[0][1]?.body));
    expect(body).toMatchObject({
      kind: "PROMO",
      placements: ["LANDING", "PLANS"],
      couponCode: "BF2026",
    });
  });

  it("imagem só depois de salvar; envia pelo formulário e mostra a recusa do servidor", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && String(url).includes("/imagem")) {
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: "Envie uma imagem PNG, JPG ou WebP." }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ items: [row] }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<SaasComunicacaoView scope="anuncios" />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    const input = (await screen.findByLabelText(
      "Enviar imagem",
    )) as HTMLInputElement;
    expect(input).toHaveAttribute("accept", "image/png,image/jpeg,image/webp");
    const file = new File([new Uint8Array([1, 2, 3])], "x.svg", {
      type: "image/svg+xml",
    });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url) === `/api/painel/anuncios-saas/${row.id}/imagem` &&
            init?.method === "POST" &&
            init.body instanceof FormData,
        ),
      ).toBe(true),
    );
    expect(
      await screen.findByText("Envie uma imagem PNG, JPG ou WebP."),
    ).toBeInTheDocument();
  });

  it("imagem enviada entra no código pelo endereço completo", async () => {
    stub([{ ...row, imageUrl: `/api/public/saas/anuncio-imagem/${row.id}` }]);
    render(<SaasComunicacaoView scope="anuncios" />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    fireEvent.click(screen.getByRole("button", { name: "Inserir no código" }));
    expect(
      (screen.getByLabelText(/Código do anúncio/) as HTMLTextAreaElement).value,
    ).toBe(
      `<img src="${window.location.origin}/api/public/saas/anuncio-imagem/${row.id}" alt="" style="max-width:100%">`,
    );
  });

  it("anúncio antigo só em texto: avisa na lista e gera o código a partir do texto", async () => {
    const m = stub([
      { ...row, linkLabel: "Assinar", linkUrl: "https://x.test/plus" },
    ]);
    render(<SaasComunicacaoView scope="anuncios" />);
    expect(
      await screen.findByText(/Só em texto: edite para gerar o código/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    const salvar = screen.getByRole("button", { name: "Salvar" });
    expect(salvar).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Gerar código a partir do texto" }),
    );
    const code = (
      screen.getByLabelText(/Código do anúncio/) as HTMLTextAreaElement
    ).value;
    expect(code).toContain("Black Friday");
    expect(code).toContain("20% no Plus");
    expect(code).toContain('href="https://x.test/plus"');
    expect(salvar).toBeEnabled();
    fireEvent.click(salvar);
    await waitFor(() => expect(writes(m)).toHaveLength(1));
    expect(JSON.parse(String(writes(m)[0][1]?.body))).toMatchObject({
      body: "",
      bodyHtml: code,
      linkUrl: null,
      linkLabel: null,
    });
  });

  it("antes de salvar o anúncio novo, a imagem pede para salvar primeiro", async () => {
    stub([]);
    render(<SaasComunicacaoView scope="anuncios" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Novo anúncio" }),
    );
    expect(screen.getByText(/Salve o anúncio primeiro/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Enviar imagem")).not.toBeInTheDocument();
  });
});

// Bug-036: o cartão dizia "No ar" só pelo status, mesmo com o anúncio fora
// da janela de datas — e o site (corretamente) não o mostrava.
describe("SaasComunicacaoView — situação real pela janela de datas (Bug-036)", () => {
  const daqui = (ms: number) => new Date(Date.now() + ms).toISOString();
  const DIA = 86_400_000;
  const publico = { packages: [], placements: ["SITE" as const] };

  it("no ar com início no futuro aparece como Agendado, com a data", async () => {
    stub([{ ...row, ...publico, startsAt: daqui(2 * DIA) }]);
    render(<SaasComunicacaoView />);
    expect(await screen.findByText("Agendado")).toBeInTheDocument();
    expect(screen.queryByText("No ar")).not.toBeInTheDocument();
    expect(screen.getByText(/começa em/i)).toBeInTheDocument();
  });

  it("no ar com fim no passado aparece como Encerrado", async () => {
    stub([{ ...row, ...publico, endsAt: daqui(-DIA) }]);
    render(<SaasComunicacaoView />);
    expect(await screen.findByText("Encerrado")).toBeInTheDocument();
    expect(screen.queryByText("No ar")).not.toBeInTheDocument();
    expect(screen.getByText(/terminou em/i)).toBeInTheDocument();
  });

  it("dentro da janela continua No ar e mostra até quando", async () => {
    stub([{ ...row, ...publico, startsAt: daqui(-DIA), endsAt: daqui(DIA) }]);
    render(<SaasComunicacaoView />);
    expect(await screen.findByText("No ar")).toBeInTheDocument();
    expect(screen.getByText(/até /i)).toBeInTheDocument();
  });
});
