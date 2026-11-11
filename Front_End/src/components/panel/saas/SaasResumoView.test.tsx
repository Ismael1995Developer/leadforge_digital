// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { SaasAdminOverview } from "@backend/lib/saas-catalog/admin-overview";
import { SaasResumoView, signupState } from "./SaasResumoView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const overview: SaasAdminOverview = {
  generatedAt: "2026-11-11T12:00:00.000Z",
  organizations: { total: 5, last30Days: 2, withoutDeal: 1 },
  byStage: [
    { slug: "saas_cadastro", label: "Cadastro", count: 0 },
    { slug: "saas_free_ativo", label: "Free ativo", count: 3 },
    { slug: "saas_plus", label: "Plus", count: 1 },
    { slug: "saas_premium", label: "Premium", count: 0 },
    { slug: "saas_em_risco", label: "Em risco", count: 1 },
    { slug: "saas_cancelada", label: "Cancelada", count: 0 },
  ],
  atRisk: 1,
  openSupportRequests: 2,
  signup: {
    serverEnabled: true,
    products: [
      {
        productKey: "leadforge_flow",
        released: true,
        releasedAt: "2026-11-10T00:00:00.000Z",
      },
      { productKey: "erp_juridico", released: false, releasedAt: null },
    ],
  },
};

function mockFetch(status: number, body: unknown = overview) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }),
  );
}

describe("signupState", () => {
  it("só abre com versão liberada E chave do servidor ligada", () => {
    expect(signupState(overview.signup, "leadforge_flow")).toBe("aberto");
    expect(signupState(overview.signup, "erp_juridico")).toBe("fechado");
    expect(
      signupState(
        { ...overview.signup, serverEnabled: false },
        "leadforge_flow",
      ),
    ).toBe("servidor-desligado");
  });
});

describe("SaasResumoView", () => {
  it("mostra totais, etapas e o estado do cadastro por produto", async () => {
    mockFetch(200);
    render(<SaasResumoView />);
    expect(await screen.findByText("Novas em 30 dias")).toBeInTheDocument();
    expect(screen.getByText("Chamados em aberto")).toBeInTheDocument();
    expect(screen.getByText("Free ativo")).toBeInTheDocument();
    expect(screen.getByText("Cadastro Free aberto")).toBeInTheDocument();
    expect(screen.getByText("Cadastro Free fechado")).toBeInTheDocument();
    expect(
      screen.getByText(/1 organização\(ões\) ainda sem negócio/),
    ).toBeInTheDocument();
  });

  it("estado vazio explica quando não há organização", async () => {
    mockFetch(200, {
      ...overview,
      organizations: { total: 0, last30Days: 0, withoutDeal: 0 },
      atRisk: 0,
    });
    render(<SaasResumoView />);
    expect(
      await screen.findByText(/Nenhuma organização ainda/),
    ).toBeInTheDocument();
  });

  it("erro oferece nova tentativa e 403 não vaza dado", async () => {
    mockFetch(500);
    const { unmount } = render(<SaasResumoView />);
    expect(
      await screen.findByText(/Não foi possível carregar/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
    unmount();

    mockFetch(403);
    render(<SaasResumoView />);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("não tem acesso"),
    );
    expect(screen.queryByText("Novas em 30 dias")).not.toBeInTheDocument();
  });

  it("no modo compacto aponta para a Gestão SaaS e esconde o cadastro", async () => {
    mockFetch(200);
    render(<SaasResumoView compact />);
    expect(
      await screen.findByRole("link", { name: "Abrir Gestão SaaS" }),
    ).toHaveAttribute("href", "/dashboard/saas/visao-geral");
    expect(screen.queryByText("Cadastro Free aberto")).not.toBeInTheDocument();
  });
});
