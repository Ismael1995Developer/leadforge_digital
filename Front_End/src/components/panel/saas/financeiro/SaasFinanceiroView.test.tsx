// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { SaasMetrics } from "@backend/lib/saas-metrics/types";
import { SaasFinanceiroView } from "./SaasFinanceiroView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const metrics: SaasMetrics = {
  generatedAt: "2026-11-15T12:00:00.000Z",
  windowDays: 30,
  simulated: true,
  mrrCents: 14800,
  arrCents: 177600,
  mrrStartCents: 9900,
  mrrChangePercent: 49.5,
  payingOrganizations: 2,
  arpaCents: 7400,
  byPackage: {
    free: { count: 0, mrrCents: 0 },
    plus: { count: 1, mrrCents: 4900 },
    premium: { count: 1, mrrCents: 9900 },
  },
  churn: {
    startCount: 4,
    churnedCount: 1,
    churnedMrrCents: 4900,
    logoPercent: 25,
    revenuePercent: 33.1,
  },
  growth: [
    { month: "2026-06", newContracts: 0 },
    { month: "2026-07", newContracts: 1 },
    { month: "2026-08", newContracts: 0 },
    { month: "2026-09", newContracts: 2 },
    { month: "2026-10", newContracts: 0 },
    { month: "2026-11", newContracts: 1 },
  ],
  delinquency: { contracts: 1, overdueCharges: 1, overdueCents: 4900 },
  revenuePerOrganization: [
    {
      organizationId: "org_1",
      organizationName: "Oficina Alfa",
      packageCode: "premium",
      monthlyCents: 9900,
      status: "active",
      simulated: true,
    },
    {
      organizationId: "org_2",
      organizationName: "Oficina Beta",
      packageCode: "plus",
      monthlyCents: 4900,
      status: "past_due",
      simulated: true,
    },
  ],
  aiCostCents: 0,
  marginPercent: null,
};

function stub(body: SaasMetrics | number) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      typeof body === "number"
        ? { ok: false, status: body, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => body },
    ),
  );
}

describe("SaasFinanceiroView", () => {
  it("mostra MRR, ARR, churn e inadimplência com o selo Simulado e o aviso", async () => {
    stub(metrics);
    render(<SaasFinanceiroView />);
    expect(await screen.findByText("Receita mensal (MRR)")).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*148,00/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*1\.776,00/)).toBeInTheDocument();
    expect(screen.getByText(/\+49,5% em 30 dias/)).toBeInTheDocument();
    expect(screen.getByText("25%")).toBeInTheDocument();
    expect(screen.getByText(/1 de 4 em 30 dias/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "A cobrança está desligada",
    );
    expect(screen.getAllByText("Simulado").length).toBeGreaterThan(1);
  });

  it("não inventa margem nem custo de IA: mostra zero e explica", async () => {
    stub(metrics);
    render(<SaasFinanceiroView />);
    expect(await screen.findByText("Margem operacional")).toBeInTheDocument();
    expect(
      screen.getByText(/indisponível: sem custos cadastrados/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/a IA não está disponível nos planos/),
    ).toBeInTheDocument();
  });

  it("lista a receita por organização com link e plano em palavras (Premium, Plus)", async () => {
    stub(metrics);
    render(<SaasFinanceiroView />);
    const link = await screen.findByRole("link", { name: "Oficina Alfa" });
    expect(link).toHaveAttribute("href", "/dashboard/saas/organizacoes/org_1");
    expect(screen.getByText(/Premium · Ativo/)).toBeInTheDocument();
    expect(screen.getByText(/Plus · Em atraso/)).toBeInTheDocument();
  });

  it("sem contratos: estado vazio e traços no lugar de percentuais", async () => {
    stub({
      ...metrics,
      simulated: false,
      mrrCents: 0,
      arrCents: 0,
      mrrChangePercent: null,
      payingOrganizations: 0,
      arpaCents: null,
      churn: {
        startCount: 0,
        churnedCount: 0,
        churnedMrrCents: 0,
        logoPercent: null,
        revenuePercent: null,
      },
      delinquency: { contracts: 0, overdueCharges: 0, overdueCents: 0 },
      revenuePerOrganization: [],
    });
    render(<SaasFinanceiroView />);
    expect(
      await screen.findByText(/Ainda não há contratos de pacote pago/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Simulado")).not.toBeInTheDocument();
    expect(
      screen.getByText(/sem base no início do período/),
    ).toBeInTheDocument();
  });

  it("erro permite tentar de novo", async () => {
    stub(500);
    render(<SaasFinanceiroView />);
    expect(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });
});
