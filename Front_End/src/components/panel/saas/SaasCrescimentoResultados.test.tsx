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
import { SaasCrescimentoResultados } from "./SaasCrescimentoResultados";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const data = {
  days: 30,
  since: "2026-10-18T00:00:00.000Z",
  clicks: 120,
  funnel: [
    {
      productKey: "erp_juridico",
      signups: 10,
      paid: 6,
      approved: 4,
      canceled: 1,
      rejected: 2,
      rejectedByReason: { SELF_REFERRAL: 2 },
    },
    {
      productKey: "leadforge_flow",
      signups: 5,
      paid: 3,
      approved: 2,
      canceled: 0,
      rejected: 0,
      rejectedByReason: {},
    },
  ],
  rewards: {
    creditIssuedCents: 15000,
    creditReversedCents: 2000,
    creditOutstandingCents: 9000,
    commissionsAvailableCents: 3000,
    commissionsPaidCents: 1000,
    commissionsReversedCents: 500,
  },
  topCodes: [
    {
      code: "ABCDEFGH",
      kind: "AFFILIATE",
      label: "Ana",
      clicks: 80,
      signups: 9,
      approved: 5,
    },
  ],
  coupons: [{ code: "BF2026", redemptions: 7 }],
  announcements: {
    impressions: 1000,
    clicks: 50,
    ctr: 0.05,
    items: [
      {
        id: "a1",
        title: "Black Friday",
        impressions: 1000,
        clicks: 50,
        ctr: 0.05,
      },
    ],
  },
};

function stub() {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      return { ok: true, status: 200, json: async () => data };
    }),
  );
  return urls;
}

describe("SaasCrescimentoResultados", () => {
  it("visão geral: cartões do período com a taxa de aprovação calculada dos totais", async () => {
    stub();
    render(<SaasCrescimentoResultados variant="geral" />);
    expect(await screen.findByText("Cadastros indicados")).toBeInTheDocument();
    expect(screen.getByText("15")).toBeInTheDocument(); // 10 + 5
    expect(screen.getByText("120")).toBeInTheDocument(); // acessos
    // 6 aprovadas de 15 cadastros
    expect(screen.getByText("40%")).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*150,00/)).toBeInTheDocument(); // crédito emitido
    expect(screen.getByText(/5 cliques|50 cliques/)).toBeInTheDocument();
  });

  it("resultados: funil, por produto com o motivo da recusa, códigos, cupons e anúncios", async () => {
    stub();
    render(<SaasCrescimentoResultados variant="resultados" />);
    expect(await screen.findByText("Funil de indicação")).toBeInTheDocument();
    expect(screen.getByText("LegisPro")).toBeInTheDocument();
    expect(screen.getByText(/autoindicação: 2/)).toBeInTheDocument();
    expect(screen.getByText("ABCDEFGH")).toBeInTheDocument();
    expect(screen.getByText("BF2026")).toBeInTheDocument();
    expect(screen.getByText("Black Friday")).toBeInTheDocument();
    expect(
      screen.getByText(/1 cancelada\(s\) por estorno e 2/),
    ).toBeInTheDocument();
  });

  it("trocar o período consulta de novo com a janela escolhida", async () => {
    const urls = stub();
    render(<SaasCrescimentoResultados variant="geral" />);
    await screen.findByText("Cadastros indicados");
    fireEvent.change(screen.getByLabelText("Período"), {
      target: { value: "90" },
    });
    await waitFor(() =>
      expect(urls.at(-1)).toBe(
        "/api/painel/saas/indicacoes/resultados?dias=90",
      ),
    );
  });

  it("erro de carga mostra alerta", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })),
    );
    render(<SaasCrescimentoResultados variant="geral" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível carregar",
    );
  });
});
