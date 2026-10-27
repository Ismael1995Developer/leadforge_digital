/**
 * Adaptadores de realizado (GOALS.3) contra o Postgres real de TESTE.
 *
 * Cada métrica com fixtures que exercitam o que CONTA e o que NÃO conta, e a
 * paridade com a fonte que já existe (cards de Financeiro › Horas, relatório
 * de horas, KPIs do CRM, Dashboard). Paridade com os KPIs do CRM só em
 * fixtures longe da meia-noite: eles cortam o mês em UTC (FIX paralelo em
 * `docs/metas.md`) e as metas no fuso da empresa — a borda é testada à parte.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run src/lib/goals/adapters.integration
 */

import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const tenantAtual = { id: "" };
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn(async () => tenantAtual.id),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(async () => "marketing") };
});

import { prisma } from "@backend/lib/prisma";
import { getComercialKpis } from "@backend/lib/comercial/kpis";
import { computeProposalsSentInRange } from "@backend/lib/dashboard/kpis";
import { getBusinessHours } from "@backend/lib/empresa/repository";
import {
  getHourlyDashboardCards,
  getHourlyReport,
} from "@backend/lib/faturamento-horas/reports";
import { sqlTs } from "@backend/lib/relatorios/sql";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  billableValueAdapter,
  createGoalRun,
  hoursBillableAdapter,
  newLeadsAdapter,
  proposalsSentAdapter,
  revenueReceivedAdapter,
  salesCountAdapter,
  type MetricAdapter,
} from "./adapters";
import { monthWindow, startOfLocalDay } from "./periods";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TZ = "America/Sao_Paulo";
const run = randomUUID().slice(0, 8);
const T = `goals-ad-${run}`;
const T_OUTRO = `goals-ad-b-${run}`;
const S = "marketing";
const MARCO = monthWindow(2030, 3, TZ);

const ler = (
  adapter: MetricAdapter,
  window = MARCO,
  scope = { tenantId: T, space: S },
) => adapter.getRealized({ ...scope, ...window, timeZone: TZ });

beforeAll(() => {
  requireTestDatabaseUrl();
});

afterAll(async () => {
  const tenants = [T, T_OUTRO];
  const where = { tenantId: { in: tenants } };
  await prisma.invoice.deleteMany({ where });
  await prisma.deal.deleteMany({ where });
  await prisma.taskTimeEntry.deleteMany({ where });
  await prisma.billableRate.deleteMany({ where });
  await prisma.task.deleteMany({ where });
  await prisma.ticket.deleteMany({ where });
  await prisma.projectPlanStage.deleteMany({ where });
  await prisma.projectPlan.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
});

// ---------------------------------------------------------------------------
// REVENUE_RECEIVED
// ---------------------------------------------------------------------------

describe("REVENUE_RECEIVED — recebido pela data do pagamento", () => {
  async function fatura(
    data: Partial<Prisma.InvoiceUncheckedCreateInput> & { amount: number },
  ) {
    await prisma.invoice.create({
      data: {
        tenantId: T,
        space: S,
        type: "RECEIVABLE",
        description: "Fatura de teste",
        dueDate: new Date("2030-03-05T00:00:00Z"),
        status: "PAID",
        paidAt: new Date("2030-03-10T15:00:00Z"),
        ...data,
      },
    });
  }

  beforeAll(async () => {
    await fatura({ amount: 1000 }); // 100.000 (sem paidAmount: vale o valor)
    await fatura({ amount: 500, paidAmount: 450 }); // 45.000 (vale o pago)
    await fatura({ amount: 250, lineType: "RECURRING_FEE" }); // 25.000
    await fatura({ amount: 300, lineType: "MEDIA_BUDGET" }); // repasse
    await fatura({ amount: 200, lineType: "THIRD_PARTY_COST" }); // repasse
    await fatura({ amount: 999, status: "CANCELLED" });
    await fatura({ amount: 77, paidAt: null }); // PAID sem data
    await fatura({ amount: 66, deletedAt: new Date() });
    await fatura({ amount: 55, type: "PAYABLE" });
    // Borda: 31/03 23:59 local entra; 01/04 00:00 local é abril.
    await fatura({ amount: 10, paidAt: new Date("2030-03-31T23:59:00-03:00") });
    await fatura({ amount: 20, paidAt: new Date("2030-04-01T00:00:00-03:00") });
    // Parcial sem data por parcela (fica de fora até o release 2) e carteira.
    await fatura({
      amount: 400,
      paidAmount: 100,
      status: "PENDING",
      paidAt: null,
      dueDate: new Date("2030-03-28T00:00:00Z"),
    });
    await fatura({
      amount: 300,
      paidAmount: 100,
      status: "PENDING",
      paidAt: null,
      dueDate: new Date("2030-03-25T00:00:00Z"),
    });
    await fatura({
      amount: 50,
      status: "PENDING",
      paidAt: null,
      dueDate: new Date("2030-03-10T00:00:00Z"),
    }); // vencida
    await fatura({
      amount: 80,
      status: "PENDING",
      paidAt: null,
      dueDate: new Date("2030-04-05T00:00:00Z"),
    }); // abril
    await fatura({
      amount: 90,
      status: "PENDING",
      paidAt: null,
      lineType: "MEDIA_BUDGET",
      dueDate: new Date("2030-03-26T00:00:00Z"),
    }); // repasse
    // Outro tenant e outro espaço não entram.
    await prisma.invoice.createMany({
      data: [
        {
          tenantId: T_OUTRO,
          space: S,
          type: "RECEIVABLE",
          description: "Outro tenant",
          amount: 5000,
          dueDate: new Date("2030-03-05T00:00:00Z"),
          status: "PAID",
          paidAt: new Date("2030-03-10T15:00:00Z"),
        },
        {
          tenantId: T,
          space: "myfamily",
          type: "RECEIVABLE",
          description: "Outro espaço",
          amount: 5000,
          dueDate: new Date("2030-03-05T00:00:00Z"),
          status: "PAID",
          paidAt: new Date("2030-03-10T15:00:00Z"),
        },
      ],
    });
  });

  it("(6) soma COALESCE(paidAmount, amount) das PAID com paidAt na janela, sem repasse, cancelada, sem data, excluída ou de outro escopo", async () => {
    expect(await ler(revenueReceivedAdapter)).toBe(
      100_000 + 45_000 + 25_000 + 1_000,
    );
  });

  it("paridade com uma consulta controlada por paidAt", async () => {
    const [row] = await prisma.$queryRaw<{ total: Prisma.Decimal | null }[]>`
      SELECT SUM(COALESCE("paidAmount", "amount")) AS total
        FROM "Invoice"
       WHERE "tenantId" = ${T} AND "space" = ${S}
         AND "type" = 'RECEIVABLE' AND "status" = 'PAID'
         AND "deletedAt" IS NULL
         AND "paidAt" >= ${sqlTs(MARCO.from)} AND "paidAt" < ${sqlTs(MARCO.to)}
         AND ("lineType" IS NULL OR "lineType" NOT IN ('MEDIA_BUDGET', 'THIRD_PARTY_COST'))`;
    const cents = Math.round(Number(row.total ?? 0) * 100);
    expect(await ler(revenueReceivedAdapter)).toBe(cents);
  });

  it("(7)(8) outro tenant e outro espaço só veem o deles", async () => {
    expect(
      await ler(revenueReceivedAdapter, MARCO, { tenantId: T_OUTRO, space: S }),
    ).toBe(500_000);
    expect(
      await ler(revenueReceivedAdapter, MARCO, { tenantId: T, space: "solar" }),
    ).toBe(0);
  });

  it("carteira: saldo a vencer até o fim do mês e o vencido, à parte", async () => {
    const portfolio = await revenueReceivedAdapter.getPortfolio({
      tenantId: T,
      space: S,
      now: new Date("2030-03-20T15:00:00Z"),
      periodStartKey: "2030-03-01",
      periodEndKey: "2030-03-31",
      timeZone: TZ,
    });
    // 25/03 (300 − 100) + 28/03 (400 − 100); abril e repasse fora.
    expect(portfolio).toEqual({
      openDueUntilPeriodEnd: 20_000 + 30_000,
      overdue: 5_000,
    });
  });

  it("carteira de um mês futuro: só o que vence nele, sem vencido", async () => {
    const portfolio = await revenueReceivedAdapter.getPortfolio({
      tenantId: T,
      space: S,
      now: new Date("2030-03-20T15:00:00Z"),
      periodStartKey: "2030-04-01",
      periodEndKey: "2030-04-30",
      timeZone: TZ,
    });
    expect(portfolio).toEqual({ openDueUntilPeriodEnd: 8_000, overdue: 0 });
  });
});

// ---------------------------------------------------------------------------
// SALES_COUNT e NEW_LEADS
// ---------------------------------------------------------------------------

describe("SALES_COUNT e NEW_LEADS — negócio do CRM", () => {
  async function negocio(data: Partial<Prisma.DealUncheckedCreateInput>) {
    await prisma.deal.create({
      data: { tenantId: T, space: S, title: "Negócio de teste", ...data },
    });
  }

  beforeAll(async () => {
    const meio = new Date("2030-03-10T15:00:00Z");
    await negocio({ stage: "WON", wonAt: meio, createdAt: meio });
    await negocio({
      stage: "WON",
      wonAt: meio,
      createdAt: new Date("2030-02-10T15:00:00Z"),
    });
    await negocio({ stage: "LOST", lostAt: meio, createdAt: meio });
    await negocio({ stage: "NEW_LEAD", createdAt: meio });
    await negocio({
      stage: "WON",
      wonAt: meio,
      deletedAt: meio,
      createdAt: meio,
    });
    // Borda no fuso (maio/junho, longe do mês de paridade).
    await negocio({
      stage: "WON",
      wonAt: new Date("2030-05-31T23:59:00-03:00"),
      createdAt: new Date("2030-05-31T23:59:00-03:00"),
    });
    await negocio({
      stage: "WON",
      wonAt: new Date("2030-06-01T00:00:00-03:00"),
      createdAt: new Date("2030-06-01T00:00:00-03:00"),
    });
    await prisma.deal.create({
      data: {
        tenantId: T_OUTRO,
        space: S,
        title: "Outro tenant",
        stage: "WON",
        wonAt: meio,
        createdAt: meio,
      },
    });
    await negocio({
      space: "myfamily",
      stage: "WON",
      wonAt: meio,
      createdAt: meio,
    });
  });

  it("(1) vendas = WON com wonAt na janela, uma por negócio (sem perdido, excluído, outro escopo)", async () => {
    expect(await ler(salesCountAdapter)).toBe(2);
  });

  it("(1) paridade com dealsWon dos KPIs do CRM (fixtures longe da meia-noite)", async () => {
    tenantAtual.id = T;
    const kpis = await getComercialKpis({ period: "2030-03" });
    expect(await ler(salesCountAdapter)).toBe(kpis.dealsWon);
  });

  it("(2) leads = negócio criado na janela, em qualquer etapa", async () => {
    // WON de março, LOST e NEW_LEAD; o WON criado em fevereiro não.
    expect(await ler(newLeadsAdapter)).toBe(3);
  });

  it("(9) borda 23:59 / 00:00 no fuso da empresa", async () => {
    expect(await ler(salesCountAdapter, monthWindow(2030, 5, TZ))).toBe(1);
    expect(await ler(salesCountAdapter, monthWindow(2030, 6, TZ))).toBe(1);
    expect(await ler(newLeadsAdapter, monthWindow(2030, 5, TZ))).toBe(1);
    // Em UTC o 23:59 de 31/05 local já é junho — o fuso faz diferença.
    expect(await ler(salesCountAdapter, monthWindow(2030, 6, "UTC"))).toBe(2);
  });

  it("(7)(8) outro tenant e outro espaço", async () => {
    expect(
      await ler(salesCountAdapter, MARCO, { tenantId: T_OUTRO, space: S }),
    ).toBe(1);
    expect(
      await ler(salesCountAdapter, MARCO, { tenantId: T, space: "myfamily" }),
    ).toBe(1);
    expect(
      await ler(newLeadsAdapter, MARCO, { tenantId: T, space: "solar" }),
    ).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// PROPOSALS_SENT — tenant fixo do Dashboard, para a paridade
// ---------------------------------------------------------------------------

describe("PROPOSALS_SENT — primeiro envio por proposta", () => {
  // `computeProposalsSentInRange` lê o tenant fixo do Dashboard ("leadforge"):
  // a paridade usa esse tenant, num espaço e ano sem outros dados de teste.
  const DASH_TENANT = "leadforge";
  const DASH_SPACE = "solar";
  const ABRIL_2031 = monthWindow(2031, 4, TZ);
  const propostas: string[] = [];

  async function proposta(envios: string[], deleted = false) {
    const p = await prisma.proposal.create({
      data: {
        tenantId: DASH_TENANT,
        space: DASH_SPACE,
        title: `Proposta ${run}`,
        deletedAt: deleted ? new Date() : null,
      },
    });
    propostas.push(p.id);
    for (const at of envios) {
      await prisma.commercialFlowEvent.create({
        data: {
          tenantId: DASH_TENANT,
          space: DASH_SPACE,
          type: "proposal.sent",
          proposalId: p.id,
          message: "Proposta enviada (teste).",
          createdAt: new Date(at),
        },
      });
    }
  }

  beforeAll(async () => {
    await proposta(["2031-04-05T15:00:00Z", "2031-04-20T15:00:00Z"]); // 1x
    await proposta(["2031-03-25T15:00:00Z", "2031-04-10T15:00:00Z"]); // março
    await proposta(["2031-04-15T15:00:00Z"], true); // excluída
    await proposta(["2031-04-16T15:00:00Z"]);
  });

  afterAll(async () => {
    await prisma.commercialFlowEvent.deleteMany({
      where: { proposalId: { in: propostas } },
    });
    await prisma.proposal.deleteMany({ where: { id: { in: propostas } } });
  });

  it("(3) conta a proposta pelo primeiro envio; reenvio e excluída não somam", async () => {
    expect(
      await ler(proposalsSentAdapter, ABRIL_2031, {
        tenantId: DASH_TENANT,
        space: DASH_SPACE,
      }),
    ).toBe(2);
  });

  it("paridade com computeProposalsSentInRange do Dashboard", async () => {
    const dashboard = await computeProposalsSentInRange({
      space: DASH_SPACE,
      range: {
        start: ABRIL_2031.from,
        end: ABRIL_2031.to,
        previousStart: ABRIL_2031.from,
        previousEnd: ABRIL_2031.from,
      },
      filters: {
        range: {
          start: ABRIL_2031.from,
          end: ABRIL_2031.to,
          previousStart: ABRIL_2031.from,
          previousEnd: ABRIL_2031.from,
        },
      },
      scopeFilter: { tenantId: DASH_TENANT, space: DASH_SPACE },
    });
    expect(
      await ler(proposalsSentAdapter, ABRIL_2031, {
        tenantId: DASH_TENANT,
        space: DASH_SPACE,
      }),
    ).toBe(dashboard);
  });

  it("outro tenant não vê as propostas", async () => {
    expect(
      await ler(proposalsSentAdapter, ABRIL_2031, {
        tenantId: T,
        space: DASH_SPACE,
      }),
    ).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// HOURS_BILLABLE e BILLABLE_VALUE
// ---------------------------------------------------------------------------

describe("HOURS_BILLABLE e BILLABLE_VALUE — a coleta do fechamento por horas", () => {
  const HOUR = 3_600;
  const NOW = new Date("2030-03-20T15:00:00Z");
  let timezone = TZ;

  async function entry(
    taskId: string,
    startedAtIso: string,
    seconds: number,
    classified = true,
  ) {
    const startedAt = new Date(startedAtIso);
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: T,
        space: S,
        taskId,
        executor: "HUMAN",
        seconds,
        regularSeconds: classified ? seconds : null,
        overtimeSeconds: classified ? 0 : null,
        startedAt,
        endedAt: new Date(startedAt.getTime() + seconds * 1000),
      },
    });
  }

  async function chamado(status: "CLOSED" | "IN_PROGRESS", clientId: string) {
    const number = 800_000 + Math.floor(Math.random() * 90_000);
    return prisma.ticket.create({
      data: {
        tenantId: T,
        space: S,
        number,
        code: `GO-${number}`,
        type: "suporte",
        requesterName: "Solicitante",
        requesterEmail: `solicitante-${number}@exemplo.test`,
        clientId,
        billingKind: "BILLABLE",
        status,
        closedAt: status === "CLOSED" ? new Date("2030-03-18T15:00:00Z") : null,
        closureReason: status === "CLOSED" ? "REQUESTER_ACCEPTED" : null,
        hourlyRateCentsSnapshot: 20_000,
      },
    });
  }

  beforeAll(async () => {
    timezone = (await getBusinessHours()).timezone;
    for (const id of [T, T_OUTRO]) {
      await prisma.tenant.create({ data: { id, slug: id, name: id } });
    }
    const client = await prisma.client.create({
      data: { tenantId: T, space: S, companyName: "Cliente Metas" },
    });
    const plan = await prisma.projectPlan.create({
      data: {
        tenantId: T,
        space: S,
        name: "Projeto Metas",
        clientId: client.id,
        billingModel: "HOURLY",
        startDate: new Date("2030-01-01T12:00:00Z"),
        endDate: new Date("2030-12-01T12:00:00Z"),
        betaActive: true,
        betaDays: 15,
        betaMonitoringFeeCents: 50_000,
        stages: {
          create: {
            tenantId: T,
            space: S,
            code: "BETA",
            label: "Beta",
            position: 4,
            status: "DONE",
            completedAt: new Date("2030-03-12T15:00:00Z"),
          },
        },
      },
    });
    await prisma.billableRate.create({
      data: {
        tenantId: T,
        space: S,
        scope: "SPACE",
        billableCentsPerHour: 9_000,
        effectiveFrom: new Date("2030-01-01T00:00:00Z"),
      },
    });
    const task = (data: { projectPlanId?: string; ticketId?: string }) =>
      prisma.task.create({
        data: { tenantId: T, space: S, title: "Tarefa metas", ...data },
      });
    const projectTask = await task({ projectPlanId: plan.id });
    // Só estimada: nunca vira hora realizada.
    await prisma.task.create({
      data: {
        tenantId: T,
        space: S,
        title: "Estimada",
        projectPlanId: plan.id,
        estimatedMinutes: 900,
      },
    });
    const closed = await chamado("CLOSED", client.id);
    const open = await chamado("IN_PROGRESS", client.id);
    const closedTask = await task({ ticketId: closed.id });
    const openTask = await task({ ticketId: open.id });

    await entry(projectTask.id, "2030-03-05T13:00:00Z", 2 * HOUR);
    await entry(projectTask.id, "2030-03-06T13:00:00Z", 30 * 60, false); // sem classificação
    // Chamado encerrado em março: entra com TODAS as sessões (inclusive a de fevereiro).
    await entry(closedTask.id, "2030-02-20T13:00:00Z", 1 * HOUR);
    await entry(closedTask.id, "2030-03-17T13:00:00Z", 30 * 60 + 59);
    // Chamado aberto: aguardando encerramento — PROJETADO, não realizado.
    await entry(openTask.id, "2030-03-10T13:00:00Z", 1 * HOUR);
  });

  const mesAteHoje = () => ({
    from: startOfLocalDay("2030-03-01", timezone),
    to: startOfLocalDay("2030-03-21", timezone),
  });

  it("(4) horas = faturáveis da competência, em minutos truncados; aberto e estimativa fora", async () => {
    const minutes = await hoursBillableAdapter.getRealized({
      tenantId: T,
      space: S,
      ...mesAteHoje(),
      timeZone: timezone,
    });
    // 2h (projeto) + 1h + 30min59s (chamado encerrado) → 3h30min59s → 210 min.
    expect(minutes).toBe(210);
  });

  it("(4) paridade com o card 'Faturáveis' de Financeiro › Horas", async () => {
    const cards = await getHourlyDashboardCards(
      { tenantId: T, space: S, canSeeCost: false },
      NOW,
    );
    const minutes = await hoursBillableAdapter.getRealized({
      tenantId: T,
      space: S,
      ...mesAteHoje(),
      timeZone: timezone,
    });
    expect(minutes).toBe(Math.floor(cards.billableSeconds / 60));
  });

  it("(5) valor faturável = billableAmountCents do relatório de horas (com a taxa fixa do Beta)", async () => {
    const report = await getHourlyReport(
      { tenantId: T, space: S, canSeeCost: false },
      { startDate: "2030-03-01", endDate: "2030-03-20" },
    );
    const cents = await billableValueAdapter.getRealized({
      tenantId: T,
      space: S,
      ...mesAteHoje(),
      timeZone: timezone,
    });
    expect(cents).toBe(report.finance.billableAmountCents);
    expect(report.finance.fixedFeesAmountCents).toBeGreaterThan(0);
  });

  it("(12) as duas métricas na mesma execução leem o mesmo resultado", async () => {
    const shared = createGoalRun();
    const input = {
      tenantId: T,
      space: S,
      ...mesAteHoje(),
      timeZone: timezone,
    };
    await hoursBillableAdapter.getRealized(input, shared);
    await billableValueAdapter.getRealized(input, shared);
    expect(shared.shared.size).toBe(1);
  });

  it("(7)(8) outro tenant e outro espaço: zero", async () => {
    for (const scope of [
      { tenantId: T_OUTRO, space: S },
      { tenantId: T, space: "myfamily" },
    ]) {
      expect(
        await hoursBillableAdapter.getRealized({
          ...scope,
          ...mesAteHoje(),
          timeZone: timezone,
        }),
      ).toBe(0);
      expect(
        await billableValueAdapter.getRealized({
          ...scope,
          ...mesAteHoje(),
          timeZone: timezone,
        }),
      ).toBe(0);
    }
  });
});
