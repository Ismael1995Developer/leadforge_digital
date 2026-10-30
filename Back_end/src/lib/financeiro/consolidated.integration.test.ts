/**
 * Consolidação financeira da empresa (Feature-005) contra o Postgres real de
 * TESTE. Março/2030, um tenant com lançamentos nos quatro espaços e um
 * segundo tenant. Prova: paridade com a tela de cada espaço, soma sem
 * duplicidade (Payment e BillingRun não somam), Particular, outro tenant,
 * cancelado e proposta fora, parcial só pelo que entrou, e caixa × competência.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run src/lib/financeiro/consolidated.integration
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { getConsolidatedFinance } from "./consolidated";
import { getFinanceStats } from "./stats";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const run = randomUUID().slice(0, 8);
const T = `fin-consol-${run}`;
const OUTRO = `fin-consol-outro-${run}`;
const DONO = { tenantId: T, canSeeSensitive: true };
const MARCO = { year: 2030, month: 3 };

const dia = (iso: string) => new Date(`${iso}T00:00:00Z`);
const as15h = (iso: string) => new Date(`${iso}T18:00:00Z`);

async function invoice(data: {
  tenantId?: string;
  space: string;
  type?: "RECEIVABLE" | "PAYABLE";
  status?: "PENDING" | "PAID" | "CANCELLED";
  amount: number;
  paidAmount?: number;
  due: string;
  paid?: string;
  billingRunId?: string;
  paymentId?: string;
}) {
  return prisma.invoice.create({
    data: {
      tenantId: data.tenantId ?? T,
      space: data.space,
      type: data.type ?? "RECEIVABLE",
      status: data.status ?? "PAID",
      description: "teste consolidado",
      amount: data.amount,
      paidAmount: data.paidAmount,
      dueDate: dia(data.due),
      paidAt: data.paid ? as15h(data.paid) : null,
      billingRunId: data.billingRunId,
      paymentId: data.paymentId,
    },
  });
}

beforeAll(async () => {
  requireTestDatabaseUrl();

  // LeadForge: recebido 1000 (com Payment aprovado espelhando o mesmo
  // dinheiro), pendente 500, cancelado 999, despesa paga 300.
  const pagamento = await prisma.payment.create({
    data: {
      tenantId: T,
      space: "marketing",
      status: "approved",
      amount: 1000,
      reference: `invoice:consol-${run}`,
    },
  });
  await invoice({
    space: "marketing",
    amount: 1000,
    due: "2030-03-10",
    paid: "2030-03-12",
    paymentId: pagamento.id,
  });
  await invoice({
    space: "marketing",
    status: "PENDING",
    amount: 500,
    due: "2030-03-20",
  });
  await invoice({
    space: "marketing",
    status: "CANCELLED",
    amount: 999,
    due: "2030-03-11",
  });
  await invoice({
    space: "marketing",
    type: "PAYABLE",
    amount: 300,
    due: "2030-03-05",
    paid: "2030-03-05",
  });
  // Proposta enviada nunca é receita.
  await prisma.proposal.create({
    data: {
      tenantId: T,
      space: "marketing",
      title: "Proposta",
      total: 50000,
      status: "SENT",
    },
  });

  // MyFamily: fechamento de horas faturado e pago (200) e um parcial
  // (400, entrou 100).
  const client = await prisma.client.create({
    data: { tenantId: T, space: "myfamily", companyName: "MyFamily" },
  });
  const fechamento = await prisma.billingRun.create({
    data: {
      tenantId: T,
      space: "myfamily",
      clientId: client.id,
      periodStartDate: "2030-02-01",
      periodEndDate: "2030-02-28",
      timezone: "America/Sao_Paulo",
      periodStart: dia("2030-02-01"),
      periodEnd: dia("2030-03-01"),
      status: "INVOICED",
    },
  });
  await invoice({
    space: "myfamily",
    amount: 200,
    due: "2030-03-15",
    paid: "2030-03-16",
    billingRunId: fechamento.id,
  });
  await invoice({
    space: "myfamily",
    status: "PENDING",
    amount: 400,
    paidAmount: 100,
    due: "2030-03-25",
  });

  // Ultratech: vence em março, pago adiantado em fevereiro.
  await invoice({
    space: "solar",
    amount: 700,
    due: "2030-03-01",
    paid: "2030-02-28",
  });

  // Fora da consolidação: Particular e outro tenant.
  await invoice({
    space: "particular",
    amount: 5000,
    due: "2030-03-10",
    paid: "2030-03-10",
  });
  await invoice({
    tenantId: OUTRO,
    space: "marketing",
    amount: 9000,
    due: "2030-03-10",
    paid: "2030-03-10",
  });
});

afterAll(async () => {
  const tenants = { tenantId: { in: [T, OUTRO] } };
  await prisma.invoice.deleteMany({ where: tenants });
  await prisma.payment.deleteMany({ where: tenants });
  await prisma.billingRun.deleteMany({ where: tenants });
  await prisma.client.deleteMany({ where: tenants });
  await prisma.proposal.deleteMany({ where: tenants });
});

describe("getConsolidatedFinance", () => {
  it("cada espaço tem o mesmo número da sua tela Financeiro", async () => {
    const dto = await getConsolidatedFinance(DONO, { period: MARCO });
    for (const s of dto.spaces) {
      const tela = await getFinanceStats({ year: "2030", month: "03" }, DONO, {
        space: s.space,
      });
      expect(s.recebido).toBe(tela.recebido);
      expect(s.pendente).toBe(tela.aReceber);
      expect(s.pago).toBe(tela.pago);
      expect(s.resultado).toBe(tela.lucroPeriodo);
    }
  });

  it("soma os três espaços uma vez só, sem Particular, outro tenant, cancelado nem proposta", async () => {
    const dto = await getConsolidatedFinance(DONO, { period: MARCO });
    expect(dto.spaces.map((s) => s.space)).toEqual([
      "marketing",
      "solar",
      "myfamily",
    ]);
    const porEspaco = Object.fromEntries(dto.spaces.map((s) => [s.space, s]));
    // Payment aprovado não soma de novo: LeadForge recebeu 1000, não 2000.
    expect(porEspaco.marketing).toMatchObject({
      receitaFaturada: 1500,
      recebido: 1000,
      recebidoCaixa: 1000,
      pendente: 500,
      despesas: 300,
      resultado: 700,
    });
    // BillingRun faturado conta só pela fatura; parcial só pelo que entrou.
    expect(porEspaco.myfamily).toMatchObject({
      receitaFaturada: 600,
      recebido: 300,
      recebidoCaixa: 200,
      pendente: 300,
    });
    expect(dto.total).toMatchObject({
      receitaFaturada: 2800,
      recebido: 2000,
      recebidoCaixa: 1200,
      pendente: 800,
      despesas: 300,
      resultado: 1700,
      receitaPrevista: 0,
      horasFaturaveisMin: 0,
    });
    expect(dto.partial).toBe(false);
  });

  it("caixa × competência: pago adiantado cai no mês do pagamento", async () => {
    const dto = await getConsolidatedFinance(DONO, { period: MARCO });
    const solar = dto.spaces.find((s) => s.space === "solar");
    expect(solar).toMatchObject({ recebido: 700, recebidoCaixa: 0 });
    expect(dto.previousPeriod).toEqual({ year: 2030, month: 2 });
    expect(dto.previousTotal.recebidoCaixa).toBe(700);
    expect(dto.previousTotal.receitaFaturada).toBe(0);
  });

  it("filtro de espaço restringe; Particular pedido de propósito continua fora", async () => {
    const dto = await getConsolidatedFinance(DONO, {
      period: MARCO,
      spaces: ["myfamily", "particular"],
    });
    expect(dto.spaces.map((s) => s.space)).toEqual(["myfamily"]);
    expect(dto.total.receitaFaturada).toBe(600);
  });

  it("sem permissão de remuneração: parcial e saldo de caixa nulo", async () => {
    const dto = await getConsolidatedFinance(
      { tenantId: T, canSeeSensitive: false },
      { period: MARCO },
    );
    expect(dto.partial).toBe(true);
    expect(dto.total.saldoCaixa).toBeNull();
  });

  it("nada é gravado: as faturas continuam onde estavam", async () => {
    const antes = await prisma.invoice.count({ where: { tenantId: T } });
    await getConsolidatedFinance(DONO, { period: MARCO });
    const depois = await prisma.invoice.groupBy({
      by: ["space"],
      where: { tenantId: T },
      _count: true,
    });
    expect(depois.reduce((n, g) => n + g._count, 0)).toBe(antes);
    expect(depois.find((g) => g.space === "myfamily")?._count).toBe(2);
  });
});
