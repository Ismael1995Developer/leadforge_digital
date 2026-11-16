// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { ResumoContratacao } from "./ResumoContratacao";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const offer = {
  productKey: "erp_juridico",
  promotionDays: 90,
  packages: [
    { code: "free", label: "Basic", monthlyCents: 5990, yearlyCents: 69900 },
    { code: "plus", label: "Plus", monthlyCents: 18900, yearlyCents: 210000 },
  ],
};

describe("ResumoContratacao", () => {
  it("mostra produto, plano, ciclo e preço da oferta, sem a promoção (decisão do dono)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(offer), { status: 200 })),
    );
    render(
      <ResumoContratacao
        productKey="erp_juridico"
        planChoice="free.yearly"
        now={new Date("2026-11-15T12:00:00Z")}
      />,
    );
    expect(await screen.findByText(/R\$\s*699,00\/ano/)).toBeInTheDocument();
    expect(screen.getByText("LegisPro")).toBeInTheDocument();
    expect(screen.getByText("Basic")).toBeInTheDocument();
    expect(screen.getByText("Anual")).toBeInTheDocument();
    // Sem aba de promoções na Gestão SaaS: a promoção não aparece no resumo.
    expect(screen.queryByText(/Promoção/)).not.toBeInTheDocument();
    expect(screen.queryByText(/dias sem cobrança/)).not.toBeInTheDocument();
  });

  it("sem oferta publicada continua mostrando o que se sabe, sem preço inventado", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
    render(
      <ResumoContratacao productKey="erp_juridico" planChoice="plus.monthly" />,
    );
    expect(screen.getByText("LegisPro")).toBeInTheDocument();
    // Feature-036: rótulo comercial mesmo sem oferta carregada (nunca o código).
    expect(screen.getByText("Plus")).toBeInTheDocument();
    expect(screen.queryByText("plus")).not.toBeInTheDocument();
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
  });

  it("sem plano escolhido diz que escolhe depois", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
    render(<ResumoContratacao productKey="leadforge_flow" planChoice={null} />);
    expect(screen.getByText("LeadForge Flow")).toBeInTheDocument();
    expect(screen.getByText(/escolhe depois/)).toBeInTheDocument();
  });
});
