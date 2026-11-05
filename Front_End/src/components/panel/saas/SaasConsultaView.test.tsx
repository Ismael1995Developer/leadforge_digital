// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SaasConsultaView } from "./SaasConsultaView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const catalog = {
  products: [
    {
      key: "erp_juridico",
      name: "ERP teste",
      modules: [{ key: "flow.crm", name: "CRM" }],
      versions: [
        {
          id: "ver_rascunho",
          versionNumber: 2,
          limitsApproved: false,
          publishedAt: null,
          published: false,
        },
      ],
    },
  ],
};

const list = {
  page: 1,
  pageSize: 20,
  total: 1,
  items: [
    {
      id: "org_ativa_01",
      name: "Org Ativa",
      createdAt: "2026-01-01T00:00:00.000Z",
      products: [
        {
          key: "erp_juridico",
          name: "ERP teste",
          versionNumber: 1,
          published: true,
          promotionEndsAt: "2026-04-01T00:00:00.000Z",
        },
      ],
    },
  ],
};

function mockList() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/catalogo")) return json(catalog);
      if (url.includes("/organizacoes/org_ativa_01")) {
        return json({
          id: "org_ativa_01",
          name: "Org Ativa",
          createdAt: "2026-01-01T00:00:00.000Z",
          calculatedAt: "2026-11-05T12:00:00.000Z",
          products: [
            {
              key: "erp_juridico",
              name: "ERP teste",
              offerVersion: {
                id: "ver_1",
                versionNumber: 1,
                limitsApproved: true,
                publishedAt: "2026-01-01T00:00:00.000Z",
                published: true,
              },
              promotions: [
                {
                  startsAt: "2026-01-01T00:00:00.000Z",
                  endsAt: "2026-04-01T00:00:00.000Z",
                },
              ],
              packages: [
                {
                  packageCode: "plus",
                  standing: "active",
                  periodEndsAt: null,
                  simulated: true,
                },
              ],
              addons: [],
              rights: {
                organizationId: "org_ativa_01",
                productKey: "erp_juridico",
                offerVersionId: "ver_1",
                promotionApplies: true,
                paidPackageApplies: true,
                generatesInvoice: false,
                modules: [
                  {
                    moduleKey: "flow.crm",
                    access: "operate",
                    write: true,
                    limits: {},
                    used: {},
                    overQuota: false,
                    canCreate: true,
                    canRead: true,
                    canExport: true,
                    killedByFlag: false,
                    sources: ["free"],
                  },
                ],
              },
              rightsBlocked: null,
            },
          ],
        });
      }
      return json(list);
    }),
  );
}

describe("SaasConsultaView", () => {
  it("mostra rascunho, a lista e o caminho do detalhe, sem ação de publicar", async () => {
    mockList();
    render(<SaasConsultaView />);
    expect(await screen.findByText("Rascunho")).toBeVisible();
    const links = screen.getAllByRole("link", { name: "Org Ativa" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute(
        "href",
        "/dashboard/configuracoes/saas/org_ativa_01",
      );
    }
    expect(screen.getByTestId("saas-tabela")).toHaveClass("hidden", "md:block");
    expect(screen.getByTestId("saas-cartoes")).toHaveClass("md:hidden");
    const filtrar = screen.getByRole("button", { name: "Filtrar" });
    expect(filtrar).toHaveClass("text-orange-300");
    expect(filtrar).not.toHaveClass("text-orange-700");
    expect(screen.queryByRole("button", { name: /publicar/i })).toBeNull();
    expect(document.body.scrollWidth).toBeLessThanOrEqual(
      document.documentElement.clientWidth || document.body.scrollWidth,
    );
  });

  it("explica a falta de acesso quando a API recusa", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "Acesso negado" }, 403)),
    );
    render(<SaasConsultaView />);
    expect(
      await screen.findByText("Sua sessão não tem acesso a esta consulta."),
    ).toBeVisible();
    expect(screen.queryByText("Org Ativa")).not.toBeInTheDocument();
  });

  it("mostra a lista vazia", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/catalogo")) return json({ products: [] });
        return json({ page: 1, pageSize: 20, total: 0, items: [] });
      }),
    );
    render(<SaasConsultaView />);
    expect(await screen.findByText("Nenhum produto gravado.")).toBeVisible();
    expect(screen.getByText("Nenhuma organização encontrada.")).toBeVisible();
  });

  it("mostra o erro da API e permite tentar de novo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "falha" }, 500)),
    );
    render(<SaasConsultaView />);
    expect(
      await screen.findByText("Não foi possível carregar a consulta."),
    ).toBeVisible();
    const retry = screen.getByRole("button", { name: "Tentar de novo" });
    expect(retry).toHaveClass("text-orange-300");
    expect(retry).not.toHaveClass("text-orange-700");
  });

  it("no detalhe mostra pacote simulado e o direito, e o link volta à lista", async () => {
    mockList();
    render(<SaasConsultaView organizationId="org_ativa_01" />);
    expect(await screen.findByText(/não gera fatura/)).toBeVisible();
    expect(screen.getByText(/plus · active · simulado/)).toBeVisible();
    const back = screen.getByRole("link", { name: "Voltar à lista" });
    expect(back).toHaveAttribute("href", "/dashboard/configuracoes/saas");
    back.focus();
    expect(back).toHaveFocus();
  });

  it("enquanto busca, anuncia o carregamento", () => {
    vi.stubGlobal("fetch", () => new Promise(() => undefined));
    render(<SaasConsultaView />);
    expect(screen.getByText("Carregando consulta")).toBeInTheDocument();
  });
});
