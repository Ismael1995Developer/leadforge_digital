/**
 * Teste de INTEGRAÇÃO (Postgres de teste) do planejamento do mês do
 * Financeiro Pessoal (Feature-008): orçamento restante de Gastos Variáveis no
 * "Falta pagar no mês", Planejamento do mês e Saldo em caixa do mês.
 *
 * Tenant próprio (`Invoice` e `FinanceBudget` não têm FK para `Tenant`): os
 * números somam só o que este arquivo criou.
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("particular"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "particular" }),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getFinanceStats } from "./stats";

const TENANT = `test-planejamento-${randomUUID()}`;
const ESCOPO = { tenantId: TENANT, canSeeSensitive: true };
const NOVEMBRO = { month: "11", year: "2026" };

async function lancar(input: {
  type?: "RECEIVABLE" | "PAYABLE";
  amount: number;
  category?: string;
  status?: "PENDING" | "PAID" | "CANCELLED";
}) {
  const status = input.status ?? "PENDING";
  await prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: "particular",
      type: input.type ?? "PAYABLE",
      description: `Lançamento ${input.category ?? "sem categoria"}`,
      amount: input.amount,
      category: input.category ?? null,
      dueDate: new Date("2026-11-10T00:00:00.000Z"),
      status,
      ...(status === "PAID"
        ? {
            paidAt: new Date("2026-11-10T12:00:00.000Z"),
            paidAmount: input.amount,
          }
        : {}),
    },
  });
}

async function orcamento(category: string, amount: number) {
  await prisma.financeBudget.create({
    data: {
      tenantId: TENANT,
      space: "particular",
      year: 2026,
      month: 11,
      category,
      amount,
    },
  });
}

beforeAll(async () => {
  await lancar({ type: "RECEIVABLE", amount: 10000 });
  await lancar({ type: "RECEIVABLE", amount: 500, status: "PAID" });
  await lancar({ amount: 1200, category: "Moradia" });
  await lancar({ amount: 300, category: "Energia Elétrica", status: "PAID" });
  await lancar({ amount: 400, category: "Dívida" });
  await lancar({ amount: 150, category: "Investimentos", status: "PAID" });
  // Alimentação: 63,32 de 1.700,00 → restam 1.636,68.
  await lancar({ amount: 63.32, category: "Alimentação", status: "PAID" });
  await lancar({ amount: 1000, category: "Alimentação", status: "CANCELLED" });
  await orcamento("Alimentação", 1700);
  // Gasolina estourada: 350 de 300 → resta 0, entra o gasto real.
  await lancar({ amount: 350, category: "Gasolina" });
  await orcamento("Gasolina", 300);
  // Lazer sem orçamento: só o gasto.
  await lancar({ amount: 40, category: "Lazer", status: "PAID" });
});

afterAll(async () => {
  await prisma.invoice.deleteMany({ where: { tenantId: TENANT } });
  await prisma.financeBudget.deleteMany({ where: { tenantId: TENANT } });
});

describe("planejamento do mês (Feature-008)", () => {
  it("Falta pagar soma o restante dos orçamentos; planejado e sobra fecham com a conta direta", async () => {
    const stats = await getFinanceStats(NOVEMBRO, ESCOPO);

    // Pago: 300 + 63,32 + 40 + investimento 150.
    expect(stats.totalPago).toBe(553.32);
    // A pagar 1.200 + 350 + dívida 400 + restante de Alimentação 1.636,68.
    expect(stats.totalAPagar).toBe(3586.68);
    expect(stats.planejamentoMes).toEqual({
      orcamentoRestante: 1636.68,
      // fixas 1.500 + dívida 400 + investimento 150 + Alimentação 1.700
      // + Gasolina 350 (estourada) + Lazer 40 (sem orçamento).
      planejado: 4140,
      receitas: 10500,
      sobra: 6360,
    });
  });

  it("com filtro de categoria, só o orçamento dela entra", async () => {
    const stats = await getFinanceStats(
      { ...NOVEMBRO, category: "Alimentação" },
      ESCOPO,
    );
    expect(stats.planejamentoMes?.orcamentoRestante).toBe(1636.68);
    expect(stats.totalAPagar).toBe(1636.68);

    const moradia = await getFinanceStats(
      { ...NOVEMBRO, category: "Moradia" },
      ESCOPO,
    );
    expect(moradia.planejamentoMes?.orcamentoRestante).toBe(0);
    expect(moradia.totalAPagar).toBe(1200);
  });

  it("sem mês selecionado nada muda: sem planejamento e sem orçamento no Falta pagar", async () => {
    const stats = await getFinanceStats({ year: "2026" }, ESCOPO);
    expect(stats.planejamentoMes).toBeNull();
    expect(stats.totalAPagar).toBe(1950);
  });

  it("espaço sem Gastos Variáveis não ganha planejamento", async () => {
    vi.mocked(getActiveSpaceId).mockResolvedValueOnce("marketing");
    const stats = await getFinanceStats(NOVEMBRO, ESCOPO);
    expect(stats.planejamentoMes).toBeNull();
  });
});
