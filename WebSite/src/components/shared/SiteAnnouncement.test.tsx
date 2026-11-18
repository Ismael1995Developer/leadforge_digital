// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { SiteAnnouncement } from "./SiteAnnouncement";

const item = (id: string, linkUrl: string | null = "https://x.test/promo") => ({
  id,
  title: `Promoção ${id}`,
  body: "Texto do anúncio.",
  linkLabel: "Ver oferta",
  linkUrl,
});

function stubFetch(byProduct: Record<string, unknown[]>) {
  const fetchMock = vi.fn(async (url: string) => {
    const produto = url.split("/anuncios/")[1]!.split("?")[0]!;
    return new Response(JSON.stringify({ items: byProduct[produto] ?? [] }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SiteAnnouncement (Feature-044)", () => {
  it("pede a posição SITE dos dois produtos e mostra o primeiro no ar", async () => {
    const fetchMock = stubFetch({
      leadforge_flow: [item("a1")],
      erp_juridico: [item("b1")],
    });
    render(<SiteAnnouncement />);
    expect(await screen.findByText("Promoção a1")).toBeInTheDocument();
    expect(fetchMock.mock.calls.map((c) => c[0] as string).sort()).toEqual([
      "/api/public/saas/anuncios/erp_juridico?posicao=SITE",
      "/api/public/saas/anuncios/leadforge_flow?posicao=SITE",
    ]);
    expect(screen.getByRole("link", { name: "Ver oferta" })).toHaveAttribute(
      "href",
      "https://x.test/promo",
    );
  });

  it("fechar lembra o anúncio e mostra o próximo na próxima visita", async () => {
    stubFetch({ leadforge_flow: [item("a1"), item("a2")] });
    const first = render(<SiteAnnouncement />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Fechar aviso" }),
    );
    expect(screen.queryByText("Promoção a1")).toBeNull();
    first.unmount();
    render(<SiteAnnouncement />);
    expect(await screen.findByText("Promoção a2")).toBeInTheDocument();
  });

  it("sem anúncio não ocupa espaço; link que não é https não vira link", async () => {
    stubFetch({ leadforge_flow: [item("a1", "javascript:alert(1)")] });
    render(<SiteAnnouncement />);
    expect(await screen.findByText("Promoção a1")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    cleanup();
    stubFetch({});
    const { container } = render(<SiteAnnouncement />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
