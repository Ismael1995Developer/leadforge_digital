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
import type { OfferDraftView } from "@backend/lib/saas-catalog/offer-editing";
import { SaasPlanosView } from "./SaasPlanosView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const crm = (openDeals: number) => ({
  moduleKey: "flow.crm",
  write: true,
  limits: { openDeals },
});

const draft: OfferDraftView = {
  productKey: "leadforge_flow",
  baseVersionId: "ver_00000001",
  baseVersionNumber: 1,
  nextVersionNumber: 2,
  pricing: {
    stage: "internal_test",
    packages: {
      plus: { monthlyCents: 4900, yearlyCents: 49000 },
      premium: { monthlyCents: 9900, yearlyCents: null },
    },
  },
  packages: { free: [crm(10)], plus: [crm(100)], premium: [crm(1000)] },
};

function stubApi(get: { status: number; body?: unknown }, post = 200) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/cadastro")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          productKey: "leadforge_flow",
          serverEnabled: true,
          released: false,
          releasedVersionNumber: null,
          releasedAt: null,
          latestVersionNumber: 1,
        }),
      };
    }
    if (init?.method === "POST") {
      return {
        ok: post === 200,
        status: post,
        json: async () => ({ versionNumber: 2 }),
      };
    }
    return {
      ok: get.status === 200,
      status: get.status,
      json: async () => get.body ?? draft,
    };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("SaasPlanosView", () => {
  it("mostra os três planos com Basic no lugar de Free e sem preço no Basic", async () => {
    stubApi({ status: 200 });
    render(<SaasPlanosView />);
    expect(
      await screen.findByRole("heading", { name: "Basic" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Plus" })).toBeInTheDocument();
    expect(screen.queryByText("Free")).not.toBeInTheDocument();
    // só Plus e Premium têm valor
    expect(screen.getAllByLabelText("Valor mensal")).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: "Revisar alterações" }),
    ).toBeDisabled();
  });

  it("editar uma cota habilita a revisão e o envio leva só a mudança", async () => {
    const fetchMock = stubApi({ status: 200 });
    render(<SaasPlanosView />);
    const field = (await screen.findAllByLabelText("Negócios abertos"))[1];
    fireEvent.change(field, { target: { value: "250" } });
    fireEvent.click(screen.getByRole("button", { name: "Revisar alterações" }));
    expect(
      screen.getByText(
        /Plus · CRM, equipe e arquivos: Negócios abertos 100 → 250/,
      ),
    ).toBeInTheDocument();

    const publish = screen.getByRole("button", { name: "Publicar versão 2" });
    expect(publish).toBeDisabled(); // motivo obrigatório
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "Ajuste de cota do Plus" },
    });
    fireEvent.click(publish);

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Versão 2 publicada",
      ),
    );
    const post = fetchMock.mock.calls.find(
      ([, init]) => init?.method === "POST",
    )!;
    expect(JSON.parse(String(post[1]?.body))).toEqual({
      baseVersionId: "ver_00000001",
      reason: "Ajuste de cota do Plus",
      limits: { plus: { "flow.crm": { openDeals: 250 } } },
    });
  });

  it("conflito de versão (409) explica e não fecha como sucesso", async () => {
    stubApi({ status: 200 }, 409);
    render(<SaasPlanosView />);
    fireEvent.change((await screen.findAllByLabelText("Negócios abertos"))[0], {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Revisar alterações" }));
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "Ajuste de cota do Basic" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Publicar versão 2" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Outra versão foi publicada",
    );
    expect(screen.queryByText(/Versão 2 publicada/)).not.toBeInTheDocument();
  });

  it("produto sem versão publicada mostra aviso e não mostra formulário", async () => {
    stubApi({ status: 404 });
    render(<SaasPlanosView />);
    expect(
      await screen.findByText(/ainda não tem versão publicada/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Revisar alterações" }),
    ).not.toBeInTheDocument();
  });

  it("erro permite tentar de novo e 403 não mostra planos", async () => {
    stubApi({ status: 500 });
    const { unmount } = render(<SaasPlanosView />);
    expect(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
    unmount();
    stubApi({ status: 403 });
    render(<SaasPlanosView />);
    expect(await screen.findByText(/não tem acesso/)).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Plus" }),
    ).not.toBeInTheDocument();
  });
});
