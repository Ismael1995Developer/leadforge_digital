// @vitest-environment jsdom
/**
 * Anúncios no /flow (Feature-019.7): um por formato, dispensa por teclado e
 * botão, popup só na Início, link seguro e falha silenciosa.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { FlowAnnouncementDTO } from "@backend/lib/saas-announcements/types";

let pathname = "/flow";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

import { FlowAnnouncements } from "./FlowAnnouncements";

const strip: FlowAnnouncementDTO = {
  id: "strip1",
  kind: "PROMO",
  format: "STRIP",
  title: "Black Friday",
  body: "20% no Plus até domingo.",
  linkLabel: "Ver oferta",
  linkUrl: "https://exemplo.com/oferta",
  frameHtml: null,
};
const corner: FlowAnnouncementDTO = {
  id: "corner1",
  kind: "PROMO",
  format: "CORNER",
  title: "Dica",
  body: "Convide sua equipe.",
  linkLabel: null,
  linkUrl: null,
  frameHtml: null,
};
const modal: FlowAnnouncementDTO = {
  id: "modal1",
  kind: "PROMO",
  format: "MODAL",
  title: "Bem-vindo ao Plus",
  body: "Conheça os novos recursos.",
  linkLabel: null,
  linkUrl: null,
  frameHtml: null,
};

const posts: string[] = [];

function stub(items: FlowAnnouncementDTO[] | "erro") {
  posts.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(url);
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (items === "erro") throw new Error("rede");
      return { ok: true, status: 200, json: async () => ({ items }) };
    }),
  );
}

beforeEach(() => {
  pathname = "/flow";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("FlowAnnouncements", () => {
  it("mostra faixa e cartão, cada um com seu botão de dispensar", async () => {
    stub([strip, corner]);
    render(<FlowAnnouncements />);
    expect(await screen.findByText("Black Friday")).toBeInTheDocument();
    expect(screen.getByText("Dica")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Dispensar aviso" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Dispensar novidade" }),
    ).toBeInTheDocument();
  });

  it("anúncio em HTML vai num iframe isolado, sem scripts nem mesma origem (Feature-039)", async () => {
    const doc = "<!doctype html><html><body><b>Colorido</b></body></html>";
    stub([{ ...strip, frameHtml: doc }]);
    const { container } = render(<FlowAnnouncements />);
    const frame = await waitFor(() => {
      const el = container.querySelector("iframe");
      expect(el).not.toBeNull();
      return el as HTMLIFrameElement;
    });
    const sandbox = frame.getAttribute("sandbox") ?? "";
    expect(sandbox).not.toContain("allow-scripts");
    expect(sandbox).not.toContain("allow-same-origin");
    expect(frame).toHaveAttribute("srcdoc", doc);
    // o HTML nunca entra no DOM da página
    expect(container.querySelector("b")).toBeNull();
  });

  it("o link abre só https em nova aba e sem opener", async () => {
    stub([strip]);
    render(<FlowAnnouncements />);
    const link = await screen.findByRole("link", { name: "Ver oferta" });
    expect(link).toHaveAttribute("href", "https://exemplo.com/oferta");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("dispensar some na hora e grava a dispensa uma vez", async () => {
    stub([strip, corner]);
    render(<FlowAnnouncements />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Dispensar aviso" }),
    );
    expect(screen.queryByText("Black Friday")).not.toBeInTheDocument();
    expect(screen.getByText("Dica")).toBeInTheDocument(); // o outro continua
    await waitFor(() =>
      expect(posts).toEqual(["/api/flow/anuncios/strip1/dispensar"]),
    );
  });

  it("o popup só aparece na Início e fechar é dispensar", async () => {
    stub([modal]);
    pathname = "/flow/crm";
    const { unmount } = render(<FlowAnnouncements />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByText("Bem-vindo ao Plus")).not.toBeInTheDocument();
    unmount();

    pathname = "/flow";
    stub([modal]);
    render(<FlowAnnouncements />);
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Bem-vindo ao Plus",
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() =>
      expect(posts).toEqual(["/api/flow/anuncios/modal1/dispensar"]),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("o texto é exibido como texto, nunca como HTML", async () => {
    stub([{ ...corner, body: "<img src=x onerror=alert(1)> oferta" }]);
    const { container } = render(<FlowAnnouncements />);
    expect(await screen.findByText(/oferta/)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("sem anúncio ou com falha de rede não mostra nada nem quebra a tela", async () => {
    stub([]);
    const a = render(<FlowAnnouncements />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(a.container).toBeEmptyDOMElement();
    a.unmount();

    stub("erro");
    const b = render(<FlowAnnouncements />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(b.container).toBeEmptyDOMElement();
  });
});
