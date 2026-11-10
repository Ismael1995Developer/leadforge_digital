/**
 * Integração do fechamento por horas contra Postgres real (TEST_DATABASE_URL).
 *
 * Cada teste monta um tenant próprio com dois clientes:
 * - A: projeto (taxa de CLIENTE R$ 150/h, Beta com taxa fixa e garantia
 *   estendida), chamado faturável (snapshot R$ 200/h) e chamado em garantia
 *   vinculado ao projeto;
 * - B: um chamado faturável — existe para provar isolamento entre clientes.
 *
 * Como rodar: npm run test -- faturamento-horas/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const cookieStore: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => {
      cookieStore[name] = value;
    },
  }),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import {
  cancelBillingRun,
  createBillingRun,
  finalizeBillingRun,
  generateMonthlyDrafts,
  getBillingRun,
  invoiceBillingRun,
  previewBillingRun,
  recalculateBillingRun,
  setMonthlyCloseSetting,
} from "./repository";
import { getHourlyReport } from "./reports";
import {
  loadBillingRunFinance,
  loadClientStatement,
} from "./statement-repository";
import type { HourlyBillingScope } from "./types";
import { FaturamentoHorasController } from "@backend/financeiro/faturamento-horas.controller";
import { FinanceiroController } from "@backend/financeiro/financeiro.controller";
import {
  nestAsFile,
  nestAsJson,
  queryOf,
} from "../../../../test/nest-as-response";

const fh = new FaturamentoHorasController();
const financeiro = new FinanceiroController();
type IdParams = { params: Promise<{ id: string }> };

const listRoute = (req: NextRequest) =>
  nestAsJson(() => fh.listar(queryOf(req)));
const createRoute = (req: NextRequest) =>
  nestAsJson(async () => fh.criar(await req.json()), 201);
const reportRoute = (req: NextRequest) =>
  nestAsJson(() => fh.relatorios(queryOf(req)));
const detailRoute = (req: NextRequest, ctx: IdParams) =>
  nestAsJson(async () => fh.ler((await ctx.params).id));
const exportRoute = (req: NextRequest, ctx: IdParams) =>
  nestAsFile(async (res) => {
    const id = (await ctx.params).id;
    const formato = new URL(req.url).searchParams.get("formato") ?? undefined;
    return fh.exportar(id, formato, res as never);
  });
const invoiceRoute = (req: NextRequest, ctx: IdParams) =>
  nestAsJson(async () => fh.cobranca((await ctx.params).id, await req.json()));

const SPACE = "marketing";
const HOUR = 3600;
const SEPT = { clientId: "", startDate: "2026-09-01", endDate: "2026-09-30" };

let TENANT = "";
let scope: HourlyBillingScope;
const actor = { id: null, name: "Teste" };

interface Fixture {
  clientA: string;
  clientB: string;
  clientBName: string;
  planA: string;
  taskProject: string;
  taskTicket: string;
  taskWarranty: string;
  taskTicketB: string;
  ticketA: string;
  executor: string;
}
let fx: Fixture;

async function entry(
  taskId: string,
  startedAtIso: string,
  seconds: number,
  classified = true,
) {
  const startedAt = new Date(startedAtIso);
  return prisma.taskTimeEntry.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      taskId,
      executor: "HUMAN",
      seconds,
      regularSeconds: classified ? seconds : null,
      overtimeSeconds: classified ? 0 : null,
      startedAt,
      endedAt: new Date(startedAt.getTime() + seconds * 1000),
      performedById: fx?.executor ?? null,
    },
  });
}

let ticketSeq = 0;
async function ticket(data: {
  clientId: string;
  billingKind: "BILLABLE" | "NON_BILLABLE_WARRANTY" | "PENDING";
  rate: number | null;
  projectPlanId?: string;
  estimatedMinutes?: number;
}) {
  ticketSeq += 1;
  // Sequencial, sem sorteio: o tenant é novo a cada teste e o número só é
  // único por (tenantId, space). O sorteio colidia às vezes (Bug-023).
  const number = 900000 + ticketSeq;
  return prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      number,
      code: `FH-${number}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `solicitante-${number}@exemplo.test`,
      clientId: data.clientId,
      billingKind: data.billingKind,
      // Chamado só cobra encerrado; competência = mês do encerramento.
      status: "CLOSED",
      closedAt: new Date("2026-09-28T15:00:00Z"),
      closureReason: "REQUESTER_ACCEPTED",
      hourlyRateCentsSnapshot: data.rate,
      projectPlanId: data.projectPlanId ?? null,
      estimatedMinutes: data.estimatedMinutes ?? null,
    },
  });
}

beforeEach(async () => {
  TENANT = `fh-${randomUUID().slice(0, 8)}`;
  // I.2: este tenant faz o papel da agência (única que as rotas atendem).
  vi.stubEnv("DEFAULT_TENANT_ID", TENANT);
  scope = { tenantId: TENANT, space: SPACE, canSeeCost: true };
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  cookieStore.lf_space = SPACE;
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });

  const executor = await prisma.user.create({
    data: {
      email: `exec-${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Executora",
      role: "colaborador",
      spaces: [SPACE],
    },
  });
  const clientA = await prisma.client.create({
    data: { tenantId: TENANT, space: SPACE, companyName: "Cliente A Horas" },
  });
  const clientBName = `Cliente B Sigiloso ${randomUUID().slice(0, 6)}`;
  const clientB = await prisma.client.create({
    data: { tenantId: TENANT, space: SPACE, companyName: clientBName },
  });

  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      name: "Projeto A",
      clientId: clientA.id,
      billingModel: "HOURLY",
      startDate: new Date("2026-08-01T12:00:00Z"),
      endDate: new Date("2026-12-01T12:00:00Z"),
      betaActive: true,
      betaDays: 15,
      betaMonitoringFeeCents: 50000,
      warrantyDays: 60,
      warrantyDaysSnapshot: 60,
      extendedWarrantyFeeCents: 80000,
      stages: {
        create: {
          tenantId: TENANT,
          space: SPACE,
          code: "BETA",
          label: "Beta",
          position: 4,
          status: "DONE",
          completedAt: new Date("2026-09-20T15:00:00Z"),
        },
      },
    },
  });

  const tkA = await ticket({
    clientId: clientA.id,
    billingKind: "BILLABLE",
    rate: 20000,
    estimatedMinutes: 60,
  });
  const tkW = await ticket({
    clientId: clientA.id,
    billingKind: "NON_BILLABLE_WARRANTY",
    rate: 20000,
    projectPlanId: plan.id,
  });
  const tkB = await ticket({
    clientId: clientB.id,
    billingKind: "BILLABLE",
    rate: 20000,
  });

  const mkTask = (data: {
    projectPlanId?: string;
    ticketId?: string;
    estimatedMinutes?: number;
  }) =>
    prisma.task.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: `Tarefa ${randomUUID().slice(0, 4)}`,
        ...data,
      },
    });
  const taskProject = await mkTask({
    projectPlanId: plan.id,
    estimatedMinutes: 600,
  });
  // Tarefa só estimada: nunca pode virar cobrança.
  await mkTask({ projectPlanId: plan.id, estimatedMinutes: 900 });
  const taskTicket = await mkTask({ ticketId: tkA.id });
  const taskWarranty = await mkTask({ ticketId: tkW.id });
  const taskTicketB = await mkTask({ ticketId: tkB.id });

  // Taxa de PROJETO: nível CLIENTE (A) acima da padrão do ESPAÇO.
  await prisma.billableRate.createMany({
    data: [
      {
        tenantId: TENANT,
        space: SPACE,
        scope: "CLIENT",
        clientId: clientA.id,
        billableCentsPerHour: 15000,
        effectiveFrom: new Date("2026-01-01T00:00:00Z"),
      },
      {
        tenantId: TENANT,
        space: SPACE,
        scope: "SPACE",
        billableCentsPerHour: 9000,
        effectiveFrom: new Date("2026-01-01T00:00:00Z"),
      },
    ],
  });
  await prisma.laborCostRate.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      userId: executor.id,
      costCentsPerHour: 5000,
      effectiveFrom: new Date("2026-01-01T00:00:00Z"),
    },
  });

  fx = {
    clientA: clientA.id,
    clientB: clientB.id,
    clientBName,
    planA: plan.id,
    taskProject: taskProject.id,
    taskTicket: taskTicket.id,
    taskWarranty: taskWarranty.id,
    taskTicketB: taskTicketB.id,
    ticketA: tkA.id,
    executor: executor.id,
  };

  // Setembro (horário de São Paulo).
  await entry(fx.taskProject, "2026-09-10T13:00:00Z", 2 * HOUR); // 2h projeto
  await entry(fx.taskTicket, "2026-09-11T13:00:00Z", 1 * HOUR); // 1h chamado
  await entry(fx.taskWarranty, "2026-09-12T13:00:00Z", 30 * 60); // 30min garantia
  await entry(fx.taskTicketB, "2026-09-12T14:00:00Z", 1 * HOUR); // cliente B
  // Fronteiras de fuso: 30/09 23:30 local entra; 31/08 23:30 local não.
  await entry(fx.taskProject, "2026-10-01T02:30:00Z", 30 * 60);
  await entry(fx.taskProject, "2026-09-01T02:30:00Z", 45 * 60);
  // Outubro: fora do período.
  await entry(fx.taskProject, "2026-10-05T13:00:00Z", 4 * HOUR);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  const where = { tenantId: TENANT };
  await prisma.billingLine.deleteMany({ where });
  await prisma.payment.deleteMany({ where });
  await prisma.invoice.deleteMany({ where });
  await prisma.billingRun.deleteMany({ where });
  await prisma.taskTimeEntry.deleteMany({ where });
  await prisma.billableRate.deleteMany({ where });
  await prisma.laborCostRate.deleteMany({ where });
  await prisma.task.deleteMany({ where });
  await prisma.ticket.deleteMany({ where });
  await prisma.projectPlanStage.deleteMany({ where });
  await prisma.projectPlan.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.pricingSettings.deleteMany({ where });
  await prisma.userActivityEvent.deleteMany({ where });
  const members = await prisma.tenantMembership.findMany({
    where,
    select: { userId: true },
  });
  await prisma.tenantMembership.deleteMany({ where });
  const userIds = [fx.executor, ...members.map((m) => m.userId)];
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
});

const sept = () => ({ ...SEPT, clientId: fx.clientA });

describe("coleta e preço", () => {
  it("projeto usa taxa de projeto, chamado usa a da triagem; valores de horas REAIS", async () => {
    const p = await previewBillingRun(scope, sept());
    const project = p.lines.filter((l) => l.sourceType === "PROJECT_TIME");
    const tickets = p.lines.filter(
      (l) => l.sourceType === "TICKET_TIME" && l.billable,
    );

    // 2h + 30min (fronteira 30/09 local) — nunca os 600+900 min estimados.
    expect(project.map((l) => l.workedSeconds).sort()).toEqual([
      30 * 60,
      2 * HOUR,
    ]);
    expect(
      project.every(
        (l) => l.hourlyRateCents === 15000 && l.rateSource === "CLIENT",
      ),
    ).toBe(true);
    expect(tickets).toHaveLength(1);
    expect(tickets[0].hourlyRateCents).toBe(20000);
    expect(tickets[0].rateSource).toBe("TICKET_TRIAGE");

    expect(p.totals.projectSeconds).toBe(2.5 * HOUR);
    expect(p.totals.projectAmountCents).toBe(37500);
    expect(p.totals.ticketAmountCents).toBe(20000);
  });

  it("garantia entra como hora NÃO faturável com valor zero", async () => {
    const p = await previewBillingRun(scope, sept());
    const warranty = p.lines.find(
      (l) => l.nonBillableReason === "NON_BILLABLE_WARRANTY",
    );
    expect(warranty?.billable).toBe(false);
    expect(warranty?.amountCents).toBe(0);
    expect(warranty?.workedSeconds).toBe(30 * 60);
    expect(p.totals.nonBillableSeconds).toBe(30 * 60);
  });

  it("Beta e garantia estendida entram como valor fixo; dias nunca viram horas", async () => {
    const p = await previewBillingRun(scope, sept());
    const fees = p.lines.filter((l) => l.rateSource === "FIXED_FEE");
    expect(fees.map((f) => [f.sourceType, f.amountCents]).sort()).toEqual([
      ["BETA_MONITORING_FEE", 50000],
      ["EXTENDED_WARRANTY_FEE", 80000],
    ]);
    expect(fees.every((f) => f.workedSeconds === null)).toBe(true);
    expect(p.totals.fixedFeesAmountCents).toBe(130000);
    expect(p.totals.totalAmountCents).toBe(37500 + 20000 + 130000);
  });

  it("período e fuso: outubro e 31/08 local ficam fora de setembro", async () => {
    const p = await previewBillingRun(scope, sept());
    const seconds = p.lines.map((l) => l.workedSeconds);
    expect(seconds).not.toContain(4 * HOUR);
    expect(seconds).not.toContain(45 * 60);
  });

  it("cliente certo e isolamento: nada do cliente B aparece no fechamento de A", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    const detail = await getBillingRun(scope, run!.id);
    expect(detail.clientId).toBe(fx.clientA);
    expect(detail.lines.some((l) => l.taskId === fx.taskTicketB)).toBe(false);
    const lines = await prisma.billingLine.findMany({
      where: { billingRunId: run!.id },
    });
    expect(lines.every((l) => l.clientId === fx.clientA)).toBe(true);
  });

  it("cliente de outro tenant/espaço é recusado", async () => {
    const other = await prisma.client.create({
      data: { tenantId: TENANT, space: "solar", companyName: "Outro espaço" },
    });
    await expect(
      previewBillingRun(scope, { ...SEPT, clientId: other.id }),
    ).rejects.toThrow(/Cliente não encontrado/);
    await expect(
      createBillingRun({ ...scope, tenantId: "outro-tenant" }, sept(), actor),
    ).rejects.toThrow(/Cliente não encontrado/);
  });
});

describe("idempotência", () => {
  it("a mesma hora não entra em dois fechamentos", async () => {
    await createBillingRun(scope, sept(), actor);
    const p = await previewBillingRun(scope, sept());
    expect(p.lines).toHaveLength(0);
    expect(p.warnings.alreadyBilledCount).toBeGreaterThan(0);
    await expect(createBillingRun(scope, sept(), actor)).rejects.toThrow(
      /Nada a fechar/,
    );
  });

  it("Nada a fechar aponta o fechamento que já prende os itens", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    const p = await previewBillingRun(scope, sept());
    expect(p.warnings.claimedRuns).toEqual([
      {
        id: run!.id,
        status: "DRAFT",
        periodStartDate: "2026-09-01",
        periodEndDate: "2026-09-30",
        count: p.warnings.alreadyBilledCount,
      },
    ]);
    await expect(createBillingRun(scope, sept(), actor)).rejects.toThrow(
      /já estão em outro fechamento \(Rascunho de 01\/09\/2026 a 30\/09\/2026\)/,
    );
  });

  it("Nada a fechar cita o motivo das horas fora da cobrança, ou o vazio", async () => {
    const client = await prisma.client.create({
      data: { tenantId: TENANT, space: SPACE, companyName: "Cliente C" },
    });
    const plan = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        name: "Projeto sem modalidade",
        clientId: client.id,
        startDate: new Date("2026-08-01T12:00:00Z"),
        endDate: new Date("2026-12-01T12:00:00Z"),
      },
    });
    const task = await prisma.task.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        title: "Tarefa sem modalidade",
        projectPlanId: plan.id,
      },
    });
    const input = { ...SEPT, clientId: client.id };
    await expect(createBillingRun(scope, input, actor)).rejects.toThrow(
      /sem horas realizadas nem taxas fixas/,
    );
    await entry(task.id, "2026-09-15T13:00:00Z", HOUR);
    await expect(createBillingRun(scope, input, actor)).rejects.toThrow(
      /1 registro\(s\) ficaram fora da cobrança: Projeto sem modalidade de cobrança definida \(1\)/,
    );
  });

  it("dois fechamentos concorrentes: só um grava", async () => {
    const results = await Promise.allSettled([
      createBillingRun(scope, sept(), actor),
      createBillingRun(scope, sept(), actor),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const runs = await prisma.billingRun.count({ where: { tenantId: TENANT } });
    expect(runs).toBe(1);
    const dup = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT COUNT(*) AS n FROM (
        SELECT "sourceType", "sourceId" FROM "BillingLine"
        WHERE "tenantId" = ${TENANT} AND "releasedAt" IS NULL
        GROUP BY 1, 2 HAVING COUNT(*) > 1
      ) d`;
    expect(Number(dup[0].n)).toBe(0);
  });

  it("o banco recusa a mesma fonte ativa em dois fechamentos, mesmo sem a trava", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    const line = await prisma.billingLine.findFirstOrThrow({
      where: { billingRunId: run!.id },
    });
    const other = await prisma.billingRun.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: fx.clientA,
        periodStartDate: "2026-09-01",
        periodEndDate: "2026-09-30",
        timezone: "America/Sao_Paulo",
        periodStart: new Date("2026-09-01T03:00:00Z"),
        periodEnd: new Date("2026-10-01T03:00:00Z"),
      },
    });
    await expect(
      prisma.billingLine.create({
        data: {
          billingRunId: other.id,
          tenantId: line.tenantId,
          space: line.space,
          clientId: line.clientId,
          sourceType: line.sourceType,
          sourceId: line.sourceId,
          description: line.description,
          rateSource: line.rateSource,
          amountCents: line.amountCents,
          billable: line.billable,
          sourceOccurredAt: line.sourceOccurredAt,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("cancelar libera as fontes para um novo fechamento", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    await cancelBillingRun(scope, run!.id, actor);
    const again = await createBillingRun(scope, sept(), actor);
    expect(again?.totalAmountCents).toBe(run!.totalAmountCents);
  });
});

describe("snapshot e imutabilidade", () => {
  it("mudar a taxa depois não altera o fechamento já gravado", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    await finalizeBillingRun(scope, run!.id, actor);
    await prisma.billableRate.updateMany({
      where: { tenantId: TENANT, scope: "CLIENT", effectiveTo: null },
      data: { effectiveTo: new Date("2026-10-01T03:00:00Z") },
    });
    await prisma.billableRate.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        scope: "CLIENT",
        clientId: fx.clientA,
        billableCentsPerHour: 99000,
        effectiveFrom: new Date("2026-10-01T03:00:00Z"),
      },
    });
    await prisma.ticket.update({
      where: { id: fx.ticketA },
      data: { hourlyRateCentsSnapshot: 1 },
    });
    const detail = await getBillingRun(scope, run!.id);
    expect(detail.totalAmountCents).toBe(run!.totalAmountCents);
    expect(
      detail.lines.find((l) => l.sourceType === "TICKET_TIME" && l.billable)
        ?.hourlyRateCents,
    ).toBe(20000);
  });

  it("FINALIZED não recalcula, não finaliza de novo com efeito e só cancela com motivo", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    const fin = await finalizeBillingRun(scope, run!.id, actor);
    expect(fin.status).toBe("FINALIZED");
    await expect(recalculateBillingRun(scope, run!.id, actor)).rejects.toThrow(
      /finalizado/,
    );
    const again = await finalizeBillingRun(scope, run!.id, actor);
    expect(again.finalizedAt).toBe(fin.finalizedAt);
    await expect(cancelBillingRun(scope, run!.id, actor)).rejects.toThrow(
      /motivo/,
    );
  });

  it("DRAFT recalcula com hora lançada depois", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    await entry(fx.taskProject, "2026-09-15T13:00:00Z", HOUR);
    const next = await recalculateBillingRun(scope, run!.id, actor);
    expect(next.projectSeconds).toBe(run!.projectSeconds + HOUR);
    expect(next.totalAmountCents).toBe(run!.totalAmountCents + 15000);
  });
});

describe("fatura: só por ação explícita", () => {
  it("finalizar não cria Invoice; cobrar cria UMA, e repetir não duplica", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    await finalizeBillingRun(scope, run!.id, actor);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(0);

    const [a, b] = await Promise.all([
      invoiceBillingRun(scope, run!.id, actor, { dueDate: "2026-10-15" }),
      invoiceBillingRun(scope, run!.id, actor, { dueDate: "2026-10-15" }),
    ]);
    expect(a.status).toBe("INVOICED");
    expect(b.invoiceId).toBe(a.invoiceId);
    const invoices = await prisma.invoice.findMany({
      where: { tenantId: TENANT },
    });
    expect(invoices).toHaveLength(1);
    expect(invoices[0].billingRunId).toBe(run!.id);
    expect(Number(invoices[0].amount)).toBe(run!.totalAmountCents / 100);
    expect(invoices[0].status).toBe("PENDING");
    // Estornar um fechamento cobrado exige motivo.
    await expect(cancelBillingRun(scope, run!.id, actor)).rejects.toThrow(
      /motivo/,
    );
  });

  it("DRAFT não pode ser cobrado", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    await expect(
      invoiceBillingRun(scope, run!.id, actor, { dueDate: "2026-10-15" }),
    ).rejects.toThrow(/rascunho/);
  });

  it("rascunho mensal: só DRAFT, um por cliente, sem fatura, idempotente", async () => {
    const now = new Date("2026-10-01T12:00:00Z");
    const off = await generateMonthlyDrafts({
      tenantId: TENANT,
      space: SPACE,
      now,
    });
    expect(off.skipped).toBe("disabled");

    await setMonthlyCloseSetting(scope, actor, { draft: true });
    const first = await generateMonthlyDrafts({
      tenantId: TENANT,
      space: SPACE,
      now,
    });
    expect(first.created).toBe(2);
    const second = await generateMonthlyDrafts({
      tenantId: TENANT,
      space: SPACE,
      now,
    });
    expect(second.created).toBe(0);

    const runs = await prisma.billingRun.findMany({
      where: { tenantId: TENANT },
    });
    expect(runs).toHaveLength(2);
    expect(
      runs.every((r) => r.status === "DRAFT" && r.origin === "MONTHLY_AUTO"),
    ).toBe(true);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(0);
    // Nem relatório ao cliente: o envio é sempre ação humana.
    expect(
      await prisma.emailDeliveryQueue.count({ where: { tenantId: TENANT } }),
    ).toBe(0);
  });

  it("fechar e lançar: o mês fecha sozinho, somando projeto e chamado numa conta a receber", async () => {
    const now = new Date("2026-10-01T12:00:00Z"); // 01/10 09:00 em São Paulo
    // Lançar sozinho liga o rascunho junto.
    expect(
      await setMonthlyCloseSetting(scope, actor, { autoInvoice: true }),
    ).toEqual({ draft: true, autoInvoice: true });

    const first = await generateMonthlyDrafts({
      tenantId: TENANT,
      space: SPACE,
      now,
    });
    expect(first).toMatchObject({
      created: 2,
      finalized: 2,
      invoiced: 2,
      pending: 0,
    });

    const runs = await prisma.billingRun.findMany({
      where: { tenantId: TENANT },
    });
    expect(runs).toHaveLength(2);
    const invoices = await prisma.invoice.findMany({
      where: { tenantId: TENANT },
    });
    expect(invoices).toHaveLength(2);
    for (const run of runs) {
      expect(run).toMatchObject({
        status: "INVOICED",
        origin: "MONTHLY_AUTO",
        finalizedById: null,
        invoicedById: null,
      });
      const invoice = invoices.find((i) => i.billingRunId === run.id)!;
      expect(invoice).toMatchObject({
        id: run.invoiceId,
        type: "RECEIVABLE",
        status: "PENDING",
        clientId: run.clientId,
        space: SPACE,
      });
      expect(Math.round(Number(invoice.amount) * 100)).toBe(
        run.totalAmountCents,
      );
      expect(invoice.dueDate.toISOString().slice(0, 10)).toBe("2026-10-11");
    }
    const runA = runs.find((r) => r.clientId === fx.clientA)!;
    expect(runA.ticketSeconds).toBe(HOUR);
    expect(runA.projectSeconds).toBeGreaterThan(0);
    expect(runA.totalAmountCents).toBe(
      runA.projectAmountCents +
        runA.ticketAmountCents +
        runA.fixedFeesAmountCents,
    );

    const again = await generateMonthlyDrafts({
      tenantId: TENANT,
      space: SPACE,
      now,
    });
    expect(again).toMatchObject({ created: 0, invoiced: 0 });
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(2);
    expect(
      await prisma.emailDeliveryQueue.count({ where: { tenantId: TENANT } }),
    ).toBe(0);

    // Desligar o rascunho desliga o lançamento — nada fica ligado escondido.
    expect(
      await setMonthlyCloseSetting(scope, actor, { draft: false }),
    ).toEqual({ draft: false, autoInvoice: false });
  });

  it("fechar e lançar não finaliza rascunho que já existia", async () => {
    const now = new Date("2026-10-01T12:00:00Z");
    await setMonthlyCloseSetting(scope, actor, { draft: true });
    await generateMonthlyDrafts({ tenantId: TENANT, space: SPACE, now });

    await setMonthlyCloseSetting(scope, actor, { autoInvoice: true });
    const later = await generateMonthlyDrafts({
      tenantId: TENANT,
      space: SPACE,
      now: new Date("2026-10-02T12:00:00Z"),
    });
    expect(later).toMatchObject({ created: 0, finalized: 0, invoiced: 0 });
    const runs = await prisma.billingRun.findMany({
      where: { tenantId: TENANT },
    });
    expect(runs.every((r) => r.status === "DRAFT")).toBe(true);
    expect(await prisma.invoice.count({ where: { tenantId: TENANT } })).toBe(0);
  });

  it("fechar e lançar: cliente bloqueado fica finalizado e pendente, os demais seguem", async () => {
    await prisma.client.update({
      where: { id: fx.clientB },
      data: { billingBlocked: true, billingBlockedAt: new Date() },
    });
    await setMonthlyCloseSetting(scope, actor, { autoInvoice: true });
    const result = await generateMonthlyDrafts({
      tenantId: TENANT,
      space: SPACE,
      now: new Date("2026-10-01T12:00:00Z"),
    });
    expect(result).toMatchObject({
      created: 2,
      finalized: 2,
      invoiced: 1,
      pending: 1,
    });

    const runB = await prisma.billingRun.findFirstOrThrow({
      where: { tenantId: TENANT, clientId: fx.clientB },
    });
    expect(runB.status).toBe("FINALIZED");
    expect(runB.invoiceId).toBeNull();
    const invoices = await prisma.invoice.findMany({
      where: { tenantId: TENANT },
      select: { clientId: true },
    });
    expect(invoices).toEqual([{ clientId: fx.clientA }]);
  });
});

describe("relatórios", () => {
  it("projeto, chamado, cliente e estimado × realizado", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    await finalizeBillingRun(scope, run!.id, actor);
    const r = await getHourlyReport(scope, {
      startDate: "2026-09-01",
      endDate: "2026-09-30",
    });

    const project = r.byProject.find((p) => p.projectPlanId === fx.planA)!;
    expect(project.estimatedMinutes).toBe(1500);
    expect(project.actualSeconds).toBe(2.5 * HOUR);
    expect(project.linkedTicketNonBillableSeconds).toBe(30 * 60);
    expect(project.fixedFeesAmountCents).toBe(130000);
    // Realizado total inclui outubro e 31/08: 2h + 30min + 45min + 4h.
    expect(project.actualAllTimeSeconds).toBe(7.25 * HOUR);

    const tk = r.byTicket.find((t) => t.ticketId === fx.ticketA)!;
    expect(tk.billableSeconds).toBe(HOUR);
    expect(tk.amountCents).toBe(20000);
    expect(tk.estimatedMinutes).toBe(60);

    const a = r.byClient.find((c) => c.clientId === fx.clientA)!;
    const b = r.byClient.find((c) => c.clientId === fx.clientB)!;
    // Finalizado sem cobrança é "a faturar", nunca "faturado".
    expect(a.finalizedAmountCents).toBe(run!.totalAmountCents);
    expect(a.billedAmountCents).toBe(0);
    expect(r.finance.finalizedAmountCents).toBe(run!.totalAmountCents);
    expect(r.finance.billedAmountCents).toBe(0);
    expect(a.toBillAmountCents).toBe(0);
    expect(b.billedAmountCents).toBe(0);
    expect(b.toBillAmountCents).toBe(20000);

    const est = r.estimateVsActual.find(
      (e) => e.kind === "PROJECT" && e.id === fx.planA,
    )!;
    expect(est.differenceSeconds).toBe(7.25 * HOUR - 1500 * 60);
    expect(est.differencePercent).toBeCloseTo(-71, 0);

    expect(r.finance.laborCostCents).not.toBeNull();
    expect(r.finance.marginCents).not.toBeNull();
  });

  it("sem permissão de custo, custo e margem vêm nulos", async () => {
    const r = await getHourlyReport(
      { ...scope, canSeeCost: false },
      { startDate: "2026-09-01", endDate: "2026-09-30" },
    );
    expect(r.finance.laborCostCents).toBeNull();
    expect(r.finance.marginCents).toBeNull();
    expect(r.byUser.every((u) => u.laborCostCents === null)).toBe(true);
  });
});

describe("modalidade de cobrança do projeto", () => {
  const setModel = (billingModel: "HOURLY" | "FIXED_PRICE" | "HYBRID" | null) =>
    prisma.projectPlan.update({
      where: { id: fx.planA },
      data: { billingModel },
    });

  it("HOURLY: horas e taxas fixas do projeto entram no fechamento", async () => {
    const p = await previewBillingRun(scope, sept());
    expect(p.totals.projectSeconds).toBe(2.5 * HOUR);
    expect(p.totals.fixedFeesAmountCents).toBe(130000);
  });

  it("FIXED_PRICE: nenhuma linha de hora nem taxa do projeto; chamado segue a triagem", async () => {
    await setModel("FIXED_PRICE");
    const p = await previewBillingRun(scope, sept());
    expect(p.lines.some((l) => l.projectPlanId === fx.planA)).toBe(false);
    expect(p.totals.projectAmountCents).toBe(0);
    expect(p.totals.fixedFeesAmountCents).toBe(0);
    expect(p.totals.ticketAmountCents).toBe(20000);
    expect(p.warnings.excluded).toContainEqual({
      reason: "FIXED_PRICE",
      count: 2,
      seconds: 2.5 * HOUR,
    });
    const run = await createBillingRun(scope, sept(), actor);
    const lines = await prisma.billingLine.findMany({
      where: { billingRunId: run!.id },
    });
    expect(lines.some((l) => l.sourceType === "PROJECT_TIME")).toBe(false);
  });

  it("FIXED_PRICE continua mostrando horas realizadas, custo e estimado × realizado", async () => {
    await setModel("FIXED_PRICE");
    const r = await getHourlyReport(scope, {
      startDate: "2026-09-01",
      endDate: "2026-09-30",
    });
    const project = r.byProject.find((p) => p.projectPlanId === fx.planA)!;
    expect(project.actualSeconds).toBe(2.5 * HOUR);
    expect(project.billableSeconds).toBe(0);
    expect(project.amountCents).toBe(0);
    expect(project.fixedFeesAmountCents).toBe(0);
    expect(r.hours.fixedPriceSeconds).toBe(2.5 * HOUR);
    expect(r.hours.excludedSeconds).toBe(0);
    // Custo do espaço no período: 2,5h projeto + 1h chamado + 30min garantia
    // (A) + 1h chamado (B), a R$ 50/h — a hora de preço fechado tem custo.
    expect(r.finance.laborCostCents).toBe(25000);
    expect(r.byUser[0].totalSeconds).toBe(5 * HOUR);
    const est = r.estimateVsActual.find(
      (e) => e.kind === "PROJECT" && e.id === fx.planA,
    )!;
    expect(est.actualSeconds).toBe(7.25 * HOUR);
  });

  it("projeto legado (sem modalidade) não ganha cobrança, nem no rascunho mensal", async () => {
    await setModel(null);
    const p = await previewBillingRun(scope, sept());
    expect(p.totals.projectAmountCents).toBe(0);
    expect(p.totals.fixedFeesAmountCents).toBe(0);
    expect(p.warnings.excluded).toContainEqual({
      reason: "BILLING_MODEL_UNSET",
      count: 2,
      seconds: 2.5 * HOUR,
    });

    await setMonthlyCloseSetting(scope, actor, { draft: true });
    await generateMonthlyDrafts({
      tenantId: TENANT,
      space: SPACE,
      now: new Date("2026-10-01T12:00:00Z"),
    });
    const projectLines = await prisma.billingLine.count({
      where: { tenantId: TENANT, projectPlanId: fx.planA },
    });
    expect(projectLines).toBe(0);
  });

  it("HYBRID: só a tarefa autorizada como adicional é cobrada; taxas fixas não", async () => {
    const { setTaskAdditionalBilling } = await import("./billing-model");
    await setModel("HYBRID");
    let p = await previewBillingRun(scope, sept());
    expect(p.totals.projectAmountCents).toBe(0);
    expect(p.warnings.excluded.map((w) => w.reason)).toContain(
      "HYBRID_NOT_AUTHORIZED",
    );

    await setTaskAdditionalBilling(
      scope,
      actor,
      fx.planA,
      fx.taskProject,
      true,
    );
    p = await previewBillingRun(scope, sept());
    expect(p.totals.projectSeconds).toBe(2.5 * HOUR);
    expect(p.totals.projectAmountCents).toBe(37500);
    expect(p.totals.fixedFeesAmountCents).toBe(0);

    await setTaskAdditionalBilling(
      scope,
      actor,
      fx.planA,
      fx.taskProject,
      false,
    );
    p = await previewBillingRun(scope, sept());
    expect(p.totals.projectAmountCents).toBe(0);
  });

  it("autorização de adicional: só em HYBRID, só tarefa do projeto, só no tenant/espaço", async () => {
    const { setTaskAdditionalBilling } = await import("./billing-model");
    await expect(
      setTaskAdditionalBilling(scope, actor, fx.planA, fx.taskProject, true),
    ).rejects.toThrow(/híbrido/);
    await setModel("HYBRID");
    // Tarefa de chamado não é "adicional do projeto".
    await expect(
      setTaskAdditionalBilling(scope, actor, fx.planA, fx.taskTicket, true),
    ).rejects.toThrow(/não encontrada/);
    await expect(
      setTaskAdditionalBilling(
        { ...scope, tenantId: "outro-tenant" },
        actor,
        fx.planA,
        fx.taskProject,
        true,
      ),
    ).rejects.toThrow(/Projeto não encontrado/);
    await expect(
      setTaskAdditionalBilling(
        { ...scope, space: "solar" },
        actor,
        fx.planA,
        fx.taskProject,
        true,
      ),
    ).rejects.toThrow(/Projeto não encontrado/);
  });

  it("trocar a modalidade é auditado e recusado fora do tenant/espaço", async () => {
    const { setProjectBillingModel, listProjectBilling } = await import(
      "./billing-model"
    );
    await expect(
      setProjectBillingModel(
        { ...scope, tenantId: "outro-tenant" },
        actor,
        fx.planA,
        "FIXED_PRICE",
      ),
    ).rejects.toThrow(/Projeto não encontrado/);
    await expect(
      setProjectBillingModel(
        { ...scope, space: "solar" },
        actor,
        fx.planA,
        "FIXED_PRICE",
      ),
    ).rejects.toThrow(/Projeto não encontrado/);

    await setProjectBillingModel(scope, actor, fx.planA, "FIXED_PRICE");
    await setProjectBillingModel(scope, actor, fx.planA, "FIXED_PRICE");
    const events = await prisma.userActivityEvent.findMany({
      where: { tenantId: TENANT, entity: "ProjectPlan", entityId: fx.planA },
    });
    expect(events).toHaveLength(1);
    expect(events[0].changes).toEqual([
      { field: "billingModel", from: "HOURLY", to: "FIXED_PRICE" },
    ]);

    const list = await listProjectBilling(scope, fx.clientA);
    expect(list.map((p) => [p.id, p.billingModel])).toEqual([
      [fx.planA, "FIXED_PRICE"],
    ]);
    await expect(
      listProjectBilling(scope, "cliente-inexistente"),
    ).rejects.toThrow(/Cliente não encontrado/);
  });

  it("fechamento FINALIZED não muda quando a modalidade muda depois", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    await finalizeBillingRun(scope, run!.id, actor);
    await setModel("FIXED_PRICE");
    const detail = await getBillingRun(scope, run!.id);
    expect(detail.totalAmountCents).toBe(run!.totalAmountCents);
    expect(detail.projectAmountCents).toBe(37500);
  });
});

describe("fatura vinculada ao fechamento", () => {
  async function invoiced() {
    const run = await createBillingRun(scope, sept(), actor);
    await finalizeBillingRun(scope, run!.id, actor);
    const done = await invoiceBillingRun(scope, run!.id, actor, {
      dueDate: "2026-10-15",
    });
    return { run: done, invoiceId: done.invoiceId! };
  }
  const financeScope = () => ({ tenantId: TENANT, canSeeSensitive: true });

  it("valor, cancelamento e exclusão pela edição comum são recusados; descrição e vencimento seguem editáveis", async () => {
    const { updateInvoice, softDeleteInvoice } = await import(
      "@backend/lib/financeiro/repository"
    );
    const { invoiceId, run } = await invoiced();
    await expect(
      updateInvoice(invoiceId, { amount: 1 }, financeScope()),
    ).rejects.toThrow(/Estornar/);
    await expect(
      updateInvoice(invoiceId, { status: "CANCELLED" }, financeScope()),
    ).rejects.toThrow(/Estornar/);
    await expect(softDeleteInvoice(invoiceId, financeScope())).rejects.toThrow(
      /não pode ser excluída/,
    );

    const edited = await updateInvoice(
      invoiceId,
      {
        description: "Horas de setembro",
        dueDate: "2026-10-20",
        amount: run.totalAmountCents / 100,
        type: "RECEIVABLE",
        clientId: fx.clientA,
        recurring: false,
        status: "PENDING",
      },
      financeScope(),
    );
    expect(edited.description).toBe("Horas de setembro");
    const inv = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
    });
    expect(Math.round(Number(inv.amount) * 100)).toBe(run.totalAmountCents);
    expect(inv.deletedAt).toBeNull();
    expect(inv.billingRunId).toBe(run.id);
  });

  it("rota PATCH responde 409 e não altera o valor", async () => {
    const { invoiceId, run } = await invoiced();
    await login("owner");
    const res = await nestAsJson(async () =>
      financeiro.atualizar(invoiceId, { amount: "10,00" }),
    );
    expect(res.status).toBe(409);
    const inv = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
    });
    expect(Math.round(Number(inv.amount) * 100)).toBe(run.totalAmountCents);
  });

  it("fatura comum continua editável e excluível como antes", async () => {
    // I.2: o repositório financeiro lê o espaço ativo da sessão; sem ator da
    // agência armado, a sessão sobrando do teste anterior não vale.
    await login("admin");
    const { createInvoice, updateInvoice, softDeleteInvoice } = await import(
      "@backend/lib/financeiro/repository"
    );
    const inv = await createInvoice(
      {
        type: "RECEIVABLE",
        description: "Avulsa",
        amount: 100,
        dueDate: "2026-10-10",
        clientId: fx.clientA,
      },
      undefined,
      SPACE,
      TENANT,
    );
    // Desde 2026-10-08 cancelar exige motivo (cancelamento lógico, com
    // autoria) — a regra vale para a fatura comum igual.
    const edited = await updateInvoice(
      inv.id,
      { amount: 250, status: "CANCELLED", cancelReason: "Lançada em dobro" },
      financeScope(),
      { id: "user-teste", name: "Teste" },
    );
    expect(edited.amount).toBe(250);
    expect(edited.status).toBe("CANCELLED");
    expect(edited.cancelReason).toBe("Lançada em dobro");
    expect(edited.cancelledById).toBe("user-teste");
    await softDeleteInvoice(inv.id, financeScope());
    const row = await prisma.invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(row.deletedAt).not.toBeNull();
  });

  it("estorno: exige motivo, cancela fatura e fechamento juntos, devolve as horas e audita", async () => {
    const { run, invoiceId } = await invoiced();
    const back = await cancelBillingRun(scope, run.id, actor, "Valor errado");
    expect(back.status).toBe("CANCELLED");
    const inv = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
    });
    expect(inv.status).toBe("CANCELLED");
    expect(inv.billingRunId).toBe(run.id);
    expect(
      await prisma.billingLine.count({
        where: { billingRunId: run.id, releasedAt: null },
      }),
    ).toBe(0);
    const event = await prisma.userActivityEvent.findFirstOrThrow({
      where: {
        tenantId: TENANT,
        type: "BILLING_RUN_CANCELLED",
        entityId: run.id,
      },
    });
    expect(event.changes).toContainEqual({
      field: "invoiceStatus",
      from: "PENDING",
      to: "CANCELLED",
    });

    const again = await createBillingRun(scope, sept(), actor);
    expect(again?.totalAmountCents).toBe(run.totalAmountCents);
  });

  it("estorno concorrente: um só efeito, uma só trilha", async () => {
    const { run } = await invoiced();
    const results = await Promise.allSettled([
      cancelBillingRun(scope, run.id, actor, "duplo clique"),
      cancelBillingRun(scope, run.id, actor, "duplo clique"),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(
      await prisma.userActivityEvent.count({
        where: {
          tenantId: TENANT,
          type: "BILLING_RUN_CANCELLED",
          entityId: run.id,
        },
      }),
    ).toBe(1);
  });

  it("estorno recusado com fatura paga ou pagamento pendente no gateway", async () => {
    const pending = await invoiced();
    await prisma.payment.create({
      data: {
        tenantId: TENANT,
        status: "pending",
        amount: 1,
        reference: `invoice:${pending.invoiceId}`,
      },
    });
    await expect(
      cancelBillingRun(scope, pending.run.id, actor, "erro"),
    ).rejects.toThrow(/pagamento pendente/);

    await prisma.invoice.update({
      where: { id: pending.invoiceId },
      data: { status: "PAID", paidAt: new Date() },
    });
    await expect(
      cancelBillingRun(scope, pending.run.id, actor, "erro"),
    ).rejects.toThrow(/já foi paga/);
    const run = await prisma.billingRun.findUniqueOrThrow({
      where: { id: pending.run.id },
    });
    expect(run.status).toBe("INVOICED");
    expect(
      await prisma.billingLine.count({
        where: { billingRunId: run.id, releasedAt: null },
      }),
    ).toBeGreaterThan(0);
  });

  it("estorno de outro tenant é recusado", async () => {
    const { run } = await invoiced();
    await expect(
      cancelBillingRun(
        { ...scope, tenantId: "outro-tenant" },
        run.id,
        actor,
        "x",
      ),
    ).rejects.toThrow(/não encontrado/);
  });
});

type Perfil = "colaborador" | "admin" | "owner";

async function login(perfil: Perfil) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Pessoa",
      role: perfil === "colaborador" ? "colaborador" : "admin",
      spaces: [SPACE],
    },
  });
  await prisma.tenantMembership.create({
    data: {
      tenantId: TENANT,
      userId: user.id,
      role: perfil === "owner" ? "owner" : "member",
      active: true,
    },
  });
  vi.mocked(auth).mockResolvedValue({
    user: { id: user.id, role: user.role, name: user.name, tenantId: TENANT },
  } as unknown as Awaited<ReturnType<typeof auth>>);
  return user;
}

const url = (path: string) =>
  new NextRequest(
    `http://localhost/api/painel/financeiro/faturamento-horas${path}`,
  );

describe("autorização e exportação", () => {
  it("colaborador não lê nem gera fechamento (403)", async () => {
    await login("colaborador");
    expect((await listRoute(url(""))).status).toBe(403);
    const res = await createRoute(
      new NextRequest(url("").url, {
        method: "POST",
        body: JSON.stringify(sept()),
      }),
    );
    expect(res.status).toBe(403);
    expect(await prisma.billingRun.count({ where: { tenantId: TENANT } })).toBe(
      0,
    );
  });

  it("admin gera, mas não vê custo; dono vê custo", async () => {
    await login("admin");
    const res = await createRoute(
      new NextRequest(url("").url, {
        method: "POST",
        body: JSON.stringify(sept()),
      }),
    );
    expect(res.status).toBe(201);
    const q = "/relatorios?startDate=2026-09-01&endDate=2026-09-30";
    const adminReport = (await (await reportRoute(url(q))).json()).report;
    expect(adminReport.finance.laborCostCents).toBeNull();

    await login("owner");
    const ownerReport = (await (await reportRoute(url(q))).json()).report;
    expect(typeof ownerReport.finance.laborCostCents).toBe("number");
  });

  it("CSV do fechamento de A não vaza nada do cliente B", async () => {
    await login("admin");
    const run = await createBillingRun(scope, sept(), actor);
    const res = await exportRoute(url(`/${run!.id}/exportar?formato=csv`), {
      params: Promise.resolve({ id: run!.id }),
    });
    expect(res.status).toBe(200);
    const csv = await res.text();
    expect(csv).toContain("Projeto A");
    expect(csv).not.toContain(fx.clientBName);
    const b = await prisma.task.findUniqueOrThrow({
      where: { id: fx.taskTicketB },
    });
    expect(csv).not.toContain(b.title);
  });

  it("fechamento de outro tenant não é exportado nem cobrado (404)", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    await finalizeBillingRun(scope, run!.id, actor);
    const outro = `fh-outro-${randomUUID().slice(0, 6)}`;
    await prisma.tenant.create({
      data: { id: outro, slug: outro, name: outro },
    });
    try {
      const user = await login("admin");
      await prisma.tenantMembership.updateMany({
        where: { userId: user.id },
        data: { tenantId: outro },
      });
      // I.2: só a agência atende a rota; `outro` faz esse papel aqui, e o 404
      // prova que o fechamento de TENANT continua inalcançável.
      vi.stubEnv("DEFAULT_TENANT_ID", outro);
      vi.mocked(auth).mockResolvedValue({
        user: { id: user.id, role: "admin", name: "Pessoa", tenantId: outro },
      } as unknown as Awaited<ReturnType<typeof auth>>);
      const params = { params: Promise.resolve({ id: run!.id }) };
      expect(
        (await exportRoute(url(`/${run!.id}/exportar`), params)).status,
      ).toBe(404);
      const inv = await invoiceRoute(
        new NextRequest(url(`/${run!.id}/cobranca`).url, {
          method: "POST",
          body: JSON.stringify({ dueDate: "2026-10-15" }),
        }),
        params,
      );
      expect(inv.status).toBe(404);
      expect(
        await prisma.invoice.count({ where: { billingRunId: run!.id } }),
      ).toBe(0);
    } finally {
      vi.stubEnv("DEFAULT_TENANT_ID", TENANT);
      const members = await prisma.tenantMembership.findMany({
        where: { tenantId: outro },
        select: { userId: true },
      });
      await prisma.userActivityEvent.deleteMany({ where: { tenantId: outro } });
      await prisma.tenantMembership.deleteMany({ where: { tenantId: outro } });
      await prisma.user.deleteMany({
        where: { id: { in: members.map((m) => m.userId) } },
      });
      await prisma.tenant.deleteMany({ where: { id: outro } });
    }
  });
});

describe("relatório do cliente e situação financeira", () => {
  it("relatório usa só as linhas congeladas, bate com o total e não vaza B nem dado interno", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    await finalizeBillingRun(scope, run!.id, actor);
    const { statement, html } = await loadClientStatement(
      scope,
      run!.id,
      "DETALHADO",
    );
    expect(statement.issues).toEqual([]);
    expect(statement.summary.totalCents).toBe(run!.totalAmountCents);
    expect(statement.summary.ticketsCents).toBe(20000);
    expect(statement.projects[0]).toMatchObject({
      label: "Projeto A",
      seconds: 2.5 * HOUR,
      amountCents: 37500,
    });
    expect(statement.covered).toEqual([
      expect.objectContaining({
        seconds: 30 * 60,
        reason: "Coberto pela garantia",
      }),
    ]);
    const taskA = await prisma.task.findUniqueOrThrow({
      where: { id: fx.taskProject },
    });
    const taskB = await prisma.task.findUniqueOrThrow({
      where: { id: fx.taskTicketB },
    });
    expect(html).toContain(taskA.title);
    expect(html).not.toContain(taskB.title);
    expect(html).not.toContain(fx.clientBName);
    expect(html).not.toContain("Executora");
    expect(html).not.toMatch(/custo|margem/i);
  });

  it("fechamento cancelado não tem relatório; outro tenant não encontra", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    await expect(
      loadClientStatement(
        { ...scope, tenantId: "outro-tenant" },
        run!.id,
        "RESUMIDO",
      ),
    ).rejects.toThrow(/não encontrado/);
    await cancelBillingRun(scope, run!.id, actor);
    await expect(
      loadClientStatement(scope, run!.id, "RESUMIDO"),
    ).rejects.toThrow(/cancelado/);
  });

  it("faturado, a receber e recebido seguem a Invoice; custo pela vigência da taxa", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    const draft = await loadBillingRunFinance(
      scope,
      await getBillingRun(scope, run!.id),
    );
    expect(draft).toMatchObject({
      expectedCents: run!.totalAmountCents,
      toInvoiceCents: 0,
      billedCents: 0,
      receivableCents: 0,
      receivedCents: 0,
    });
    // 2h30 de projeto + 1h de chamado + 30min de garantia a R$ 50/h.
    expect(draft.cost?.laborCostCents).toBe(20000);
    expect(
      draft.cost?.breakdown.find((b) => b.category === "NON_BILLABLE"),
    ).toMatchObject({ revenueCents: 0, costCents: 2500, marginCents: -2500 });

    await finalizeBillingRun(scope, run!.id, actor);
    const finalized = await loadBillingRunFinance(
      { ...scope, canSeeCost: false },
      await getBillingRun(scope, run!.id),
    );
    expect(finalized).toMatchObject({
      expectedCents: 0,
      toInvoiceCents: run!.totalAmountCents,
      billedCents: 0,
      receivableCents: 0,
      receivedCents: 0,
    });

    const invoiced = await invoiceBillingRun(scope, run!.id, actor, {
      dueDate: "2026-10-15",
    });
    const pending = await loadBillingRunFinance(
      { ...scope, canSeeCost: false },
      await getBillingRun(scope, run!.id),
    );
    expect(pending).toMatchObject({
      toInvoiceCents: 0,
      billedCents: run!.totalAmountCents,
      receivableCents: run!.totalAmountCents,
      receivedCents: 0,
      cost: null,
    });

    await prisma.invoice.update({
      where: { id: invoiced.invoiceId! },
      data: { status: "PAID", paidAt: new Date("2026-10-10T12:00:00Z") },
    });
    const paid = await loadBillingRunFinance(
      scope,
      await getBillingRun(scope, run!.id),
    );
    expect(paid.receivableCents).toBe(0);
    expect(paid.receivedCents).toBe(run!.totalAmountCents);
    expect(paid.billedCents).toBe(run!.totalAmountCents);
    expect(paid.invoice?.status).toBe("PAID");

    // Período: o mesmo valor aparece uma vez em faturado (e como recebido),
    // nunca somado ao fechamento E à fatura.
    const report = await getHourlyReport(scope, {
      startDate: "2026-09-01",
      endDate: "2026-09-30",
    });
    expect(report.finance).toMatchObject({
      draftAmountCents: 0,
      finalizedAmountCents: 0,
      billedAmountCents: run!.totalAmountCents,
      receivableAmountCents: 0,
      receivedAmountCents: run!.totalAmountCents,
    });
  });

  it("detalhe pela rota: admin não vê custo, dono vê", async () => {
    const run = await createBillingRun(scope, sept(), actor);
    const params = { params: Promise.resolve({ id: run!.id }) };
    await login("admin");
    const admin = await (await detailRoute(url(`/${run!.id}`), params)).json();
    expect(admin.finance.expectedCents).toBe(run!.totalAmountCents);
    expect(admin.finance.cost).toBeNull();
    await login("owner");
    const owner = await (await detailRoute(url(`/${run!.id}`), params)).json();
    expect(owner.finance.cost.laborCostCents).toBe(20000);
  });
});
