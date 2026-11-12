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
import { SaasOfertaRascunho } from "./SaasOfertaRascunho";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const comparison = {
  baseVersionNumber: 3,
  nextVersionNumber: 4,
  stageBefore: "internal_test",
  stageAfter: "approved",
  changes: [
    "etapa do preço: internal_test → approved",
    "plus.mensal: 4900 → 7900",
  ],
  organizationsOnBase: 5,
  activeSubscriptionsOnBase: 2,
  signupDefaultVersionNumber: 3,
  stale: false,
};
const draft = {
  baseVersionId: "v3",
  patch: {},
  stage: "approved",
  effectiveFrom: null,
  reason: "x",
  updatedAt: "2026-11-12T00:00:00.000Z",
};
const versions = [
  {
    versionId: "v3",
    versionNumber: 3,
    published: true,
    publishedAt: "2026-11-10T12:00:00.000Z",
    stage: "internal_test",
    prices: { plus: 4900, premium: 9900 },
    organizations: 5,
    subscriptions: 2,
    signupDefault: true,
  },
];

function stub(opts: { hasDraft?: boolean } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (init?.method === "POST") {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, versionNumber: 4 }),
      };
    }
    if (u.endsWith("/rascunho")) {
      return {
        ok: true,
        status: 200,
        json: async () =>
          opts.hasDraft === false
            ? { draft: null, comparison: null }
            : { draft, comparison },
      };
    }
    return { ok: true, status: 200, json: async () => ({ versions }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderIt = (onPublished = vi.fn()) =>
  render(
    <SaasOfertaRascunho
      productKey="leadforge_flow"
      productLabel="LeadForge Flow"
      refreshKey={0}
      onPublished={onPublished}
    />,
  );

describe("SaasOfertaRascunho", () => {
  it("mostra o histórico e, sem rascunho, nenhum cartão de rascunho", async () => {
    stub({ hasDraft: false });
    renderIt();
    expect(await screen.findByText("Histórico de versões")).toBeInTheDocument();
    expect(screen.getByText("Cadastro")).toBeInTheDocument();
    expect(screen.queryByText(/Rascunho da versão/)).not.toBeInTheDocument();
  });

  it("rascunho mostra a comparação e quem fica na versão antiga", async () => {
    stub();
    renderIt();
    expect(await screen.findByText("Rascunho da versão 4")).toBeInTheDocument();
    expect(screen.getByText(/plus.mensal: 4900 → 7900/)).toBeInTheDocument();
    expect(
      screen.getByText(/5 organização\(ões\) e 2 assinatura\(s\)/),
    ).toBeInTheDocument();
  });

  it("preço comercial só publica com a confirmação marcada", async () => {
    const fetchMock = stub();
    const onPublished = vi.fn();
    renderIt(onPublished);
    fireEvent.click(
      await screen.findByRole("button", { name: "Publicar versão 4" }),
    );
    const confirmar = screen.getByRole("button", {
      name: "Confirmar publicação",
    });
    expect(confirmar).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Confirmo que estes são os preços/));
    fireEvent.click(confirmar);
    await waitFor(() => expect(onPublished).toHaveBeenCalledWith(4));
    const post = fetchMock.mock.calls.find(
      ([, init]) => init?.method === "POST",
    )!;
    expect(JSON.parse(String(post[1]?.body))).toEqual({
      confirmCommercial: true,
    });
  });

  it("rascunho desatualizado não publica", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        json: async () =>
          String(url).endsWith("/rascunho")
            ? { draft, comparison: { ...comparison, stale: true } }
            : { versions },
      })),
    );
    renderIt();
    expect(await screen.findByText("Desatualizado")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Publicar versão 4" }),
    ).toBeDisabled();
  });

  it("falha ao carregar mostra erro com nova tentativa", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500 })),
    );
    renderIt();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível carregar",
    );
    expect(
      screen.getByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });
});
