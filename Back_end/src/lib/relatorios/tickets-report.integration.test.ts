/**
 * Relatório de Tickets/SLA contra Postgres real (TEST_DATABASE_URL).
 *
 * Usa março/2018 como período — longe de qualquer dado criado "agora" por
 * outras suítes rodando em paralelo — e um `now` fixo, para o SLA ser
 * determinístico.
 *
 * Como rodar localmente:
 *   npm run test -- relatorios/tickets-report.integration
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import type { ReportContext } from "./context";
import { getTicketsReport, loadTicketKpis } from "./tickets-report";

const TENANT = "leadforge";
const SPACE = "myfamily";
const NOW = new Date("2018-03-20T15:00:00.000Z");
const MARCO = { from: "2018-03-01", to: "2018-03-31" };
const PAGE = { page: 1, pageSize: 100 };

const ctx = (isAdmin: boolean): ReportContext => ({
  tenantId: TENANT,
  space: getSpace(SPACE),
  viewerId: "tickets-report-viewer",
  isAdmin,
  now: NOW,
});

const ticketIds: string[] = [];
const taskIds: string[] = [];
const planIds: string[] = [];
const userIds: string[] = [];
let seq = 880_000 + Math.floor(Math.random() * 50_000);
let projeto: { id: string; name: string };
let colaborador: { id: string };

async function chamado(data: {
  createdAt: string;
  tenantId?: string;
  space?: string;
  status?:
    | "OPEN"
    | "IN_PROGRESS"
    | "WAITING"
    | "RESOLVED"
    | "CLOSED"
    | "CANCELLED";
  priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  category?: string;
  workKind?: "BUG" | "IMPROVEMENT";
  billingKind?:
    | "PENDING"
    | "BILLABLE"
    | "NON_BILLABLE_PROJECT"
    | "NON_BILLABLE_WARRANTY"
    | "NON_BILLABLE_OTHER";
  projectPlanId?: string;
  triageDueAt?: string;
  triagedAt?: string;
  estimatedMinutes?: number;
  estimatedAmountCents?: number;
  deletedAt?: string;
  assigneeId?: string;
}) {
  seq += 1;
  const space = data.space ?? SPACE;
  const tenantId = data.tenantId ?? TENANT;
  const task = await prisma.task.create({
    data: {
      tenantId,
      space,
      title: `Task chamado ${randomUUID()}`,
      assigneeId: data.assigneeId ?? null,
    },
    select: { id: true },
  });
  taskIds.push(task.id);
  const t = await prisma.ticket.create({
    data: {
      tenantId,
      space,
      number: seq,
      code: `RT-${seq}`,
      type: "suporte",
      subject: `Chamado ${seq}`,
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
      createdAt: new Date(data.createdAt),
      status: data.status ?? "OPEN",
      priority: data.priority ?? "MEDIUM",
      category: data.category ?? null,
      workKind: data.workKind ?? null,
      billingKind: data.billingKind ?? "PENDING",
      projectPlanId: data.projectPlanId ?? null,
      projectLinkState: data.projectPlanId ? "APPROVED" : "NONE",
      triageDueAt: data.triageDueAt ? new Date(data.triageDueAt) : null,
      triagedAt: data.triagedAt ? new Date(data.triagedAt) : null,
      estimatedMinutes: data.estimatedMinutes ?? null,
      estimatedAmountCents: data.estimatedAmountCents ?? null,
      deletedAt: data.deletedAt ? new Date(data.deletedAt) : null,
    },
  });
  ticketIds.push(t.id);
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: t.id },
  });
  return t;
}

beforeAll(async () => {
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      origin: "MANUAL",
      name: `Projeto relatório ${randomUUID()}`,
      startDate: new Date("2018-01-01T00:00:00.000Z"),
      endDate: new Date("2018-12-31T00:00:00.000Z"),
    },
    select: { id: true, name: true },
  });
  planIds.push(plan.id);
  projeto = plan;
  const user = await prisma.user.create({
    data: {
      email: `tickets-report-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaboradora Relatório",
      role: "colaborador",
      spaces: [SPACE],
    },
    select: { id: true },
  });
  userIds.push(user.id);
  colaborador = user;

  // A — bug do Beta, resolvido, triado em 2h (dentro do prazo).
  await chamado({
    createdAt: "2018-03-05T12:00:00.000Z",
    status: "RESOLVED",
    priority: "HIGH",
    category: "site-b2b",
    workKind: "BUG",
    billingKind: "NON_BILLABLE_PROJECT",
    projectPlanId: plan.id,
    triageDueAt: "2018-03-06T12:00:00.000Z",
    triagedAt: "2018-03-05T14:00:00.000Z",
  });
  // B — melhoria faturável, triada 48h depois (fora do prazo).
  await chamado({
    createdAt: "2018-03-05T13:00:00.000Z",
    priority: "URGENT",
    workKind: "IMPROVEMENT",
    billingKind: "BILLABLE",
    triageDueAt: "2018-03-06T13:00:00.000Z",
    triagedAt: "2018-03-07T13:00:00.000Z",
    estimatedMinutes: 120,
    estimatedAmountCents: 30000,
  });
  // C — sem triagem, prazo vencido (e é da colaboradora).
  await chamado({
    createdAt: "2018-03-10T12:00:00.000Z",
    triageDueAt: "2018-03-11T12:00:00.000Z",
    assigneeId: user.id,
  });
  // D — sem triagem, ainda no prazo.
  await chamado({
    createdAt: "2018-03-19T12:00:00.000Z",
    triageDueAt: "2018-03-21T12:00:00.000Z",
  });
  // E — cancelado sem triagem: não "vence".
  await chamado({
    createdAt: "2018-03-12T12:00:00.000Z",
    status: "CANCELLED",
    triageDueAt: "2018-03-13T12:00:00.000Z",
  });
  // F — bug em garantia, fechado, chamado antigo sem prazo.
  await chamado({
    createdAt: "2018-03-12T15:00:00.000Z",
    status: "CLOSED",
    workKind: "BUG",
    billingKind: "NON_BILLABLE_WARRANTY",
  });
  // G — 31/03 23:59:59 em São Paulo: DENTRO de março.
  await chamado({ createdAt: "2018-04-01T02:59:59.000Z" });
  // H — 01/04 00:00 em São Paulo: fora de março.
  await chamado({ createdAt: "2018-04-01T03:00:00.000Z" });
  // Fora do escopo: outro espaço, outro tenant, excluído.
  await chamado({
    createdAt: "2018-03-15T12:00:00.000Z",
    space: "marketing",
    billingKind: "BILLABLE",
    estimatedAmountCents: 999999,
  });
  await chamado({
    createdAt: "2018-03-15T12:00:00.000Z",
    tenantId: `outro-${randomUUID()}`,
    billingKind: "BILLABLE",
    estimatedAmountCents: 999999,
  });
  await chamado({
    createdAt: "2018-03-15T12:00:00.000Z",
    deletedAt: "2018-03-16T12:00:00.000Z",
  });
});

afterAll(async () => {
  await prisma.task.updateMany({
    where: { id: { in: taskIds } },
    data: { ticketId: null },
  });
  await prisma.ticket.deleteMany({ where: { id: { in: ticketIds } } });
  await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

/** Todo caminho de campo monetário dentro do payload (vazio = nada vazou). */
function moneyKeys(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((v, i) => moneyKeys(v, `${path}[${i}]`));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => {
      const here = path ? `${path}.${k}` : k;
      return /cents|amount|valor|preco|price/i.test(k)
        ? [here]
        : moneyKeys(v, here);
    });
  }
  return [];
}

describe("getTicketsReport", () => {
  it("totais do período no fuso da operação, sem outro espaço/tenant/excluído", async () => {
    const r = await getTicketsReport(ctx(true), { ...MARCO, ...PAGE });
    expect(r.totals).toEqual({
      created: 7,
      concluded: 2,
      cancelled: 1,
      open: 4,
    });
    expect(r.tickets.total).toBe(7);
    expect(r.tickets.items).toHaveLength(7);
  });

  it("SLA de triagem agregado no banco bate com a regra por chamado", async () => {
    const r = await getTicketsReport(ctx(true), { ...MARCO, ...PAGE });
    expect(r.sla).toEqual({
      triagedWithSla: 2,
      withinSla: 1,
      outsideSla: 1,
      withinPercent: 50,
      overdueNow: 1,
      pendingWithinSla: 1,
      withoutSla: 3,
      avgTriageSeconds: 25 * 3600,
      medianTriageSeconds: 25 * 3600,
    });
    const porLinha = r.tickets.items.reduce<Record<string, number>>(
      (acc, t) => ({ ...acc, [t.slaState]: (acc[t.slaState] ?? 0) + 1 }),
      {},
    );
    expect(porLinha).toEqual({
      WITHIN: r.sla.withinSla,
      OUTSIDE: r.sla.outsideSla,
      OVERDUE: r.sla.overdueNow,
      PENDING: r.sla.pendingWithinSla,
      NO_SLA: r.sla.withoutSla,
    });
  });

  it("classificação e cortes: bug Beta, bug garantia, melhoria, faturável, projeto", async () => {
    const r = await getTicketsReport(ctx(true), { ...MARCO, ...PAGE });
    expect(r.classification).toEqual({
      billable: 1,
      betaBugs: 1,
      warrantyBugs: 1,
      improvements: 1,
      nonBillableOther: 0,
      pendingBilling: 4,
    });
    expect(r.byProject).toEqual([
      { key: null, label: "Sem projeto", count: 6 },
      { key: projeto.id, label: projeto.name, count: 1 },
    ]);
    expect(r.byPriority[0]).toMatchObject({ key: "URGENT", count: 1 });
    expect(r.byCategory.find((c) => c.key === "site-b2b")?.count).toBe(1);
  });

  it("evolução diária: criados × concluídos por data de abertura", async () => {
    const r = await getTicketsReport(ctx(true), { ...MARCO, ...PAGE });
    expect(r.granularity).toBe("day");
    expect(r.evolution).toHaveLength(31);
    const dia = (key: string) => r.evolution.find((p) => p.key === key);
    expect(dia("2018-03-05")).toMatchObject({ created: 2, concluded: 1 });
    expect(dia("2018-03-12")).toMatchObject({ created: 2, concluded: 1 });
    expect(dia("2018-03-31")).toMatchObject({ created: 1, concluded: 0 });
    expect(dia("2018-03-01")).toMatchObject({ created: 0, concluded: 0 });
  });

  it("ano: Jan..Dez com número fixo de queries (sem uma por mês)", async () => {
    const spy = vi.spyOn(prisma, "$queryRaw");
    const r = await getTicketsReport(ctx(true), {
      from: "2018-01-01",
      to: "2018-12-31",
      ...PAGE,
    });
    expect(spy).toHaveBeenCalledTimes(2); // SLA + evolução
    spy.mockRestore();
    expect(r.granularity).toBe("month");
    expect(r.evolution.map((p) => p.label)).toHaveLength(12);
    expect(r.evolution[2]).toMatchObject({ label: "Mar", created: 7 });
    expect(r.evolution[3]).toMatchObject({ label: "Abr", created: 1 });
  });

  it("financeiro: admin vê soma e valor por linha; colaborador não recebe nada", async () => {
    const admin = await getTicketsReport(ctx(true), { ...MARCO, ...PAGE });
    expect(admin.financial).toEqual({
      billableCount: 1,
      billableEstimatedMinutes: 120,
      billableEstimatedAmountCents: 30000,
    });
    expect(
      admin.tickets.items.some((t) => t.estimatedAmountCents === 30000),
    ).toBe(true);
    // Contraprova do detector abaixo: no payload do ADMIN ele acha os campos.
    expect(moneyKeys(admin).length).toBeGreaterThan(0);

    const colab = await getTicketsReport(ctx(false), { ...MARCO, ...PAGE });
    expect(colab.financial).toBeNull();
    for (const t of colab.tickets.items) {
      expect(t).not.toHaveProperty("estimatedAmountCents");
    }
    // Varre o payload inteiro: o que não pode atravessar é CAMPO EM DINHEIRO,
    // em qualquer profundidade. Procurar o número 30000 no JSON cru era frágil
    // — `avgTriageSeconds`/`medianTriageSeconds` são segundos agregados sobre
    // todos os chamados do período e podem coincidir com ele.
    expect(moneyKeys(colab)).toEqual([]);
  });

  it("filtro por projeto usa só o vínculo de correção", async () => {
    const r = await getTicketsReport(ctx(false), {
      ...MARCO,
      ...PAGE,
      projectPlanId: projeto.id,
    });
    expect(r.totals.created).toBe(1);
    expect(r.classification.betaBugs).toBe(1);
  });

  it("filtro por colaborador = responsável pela tarefa do chamado", async () => {
    const r = await loadTicketKpis(ctx(false), {
      ...MARCO,
      userId: colaborador.id,
    });
    expect(r.totals.created).toBe(1);
    expect(r.sla.overdueNow).toBe(1);

    const ninguem = await loadTicketKpis(ctx(false), {
      ...MARCO,
      userId: `sem-tarefas-${randomUUID()}`,
    });
    expect(ninguem.totals.created).toBe(0);
    expect(ninguem.sla.withinPercent).toBeNull();
  });

  it("projeto de outro espaço como filtro não traz nada", async () => {
    const outro = await prisma.projectPlan.create({
      data: {
        tenantId: TENANT,
        space: "marketing",
        origin: "MANUAL",
        name: "Projeto de outro espaço",
        startDate: new Date("2018-01-01T00:00:00.000Z"),
        endDate: new Date("2018-12-31T00:00:00.000Z"),
      },
    });
    planIds.push(outro.id);
    const r = await getTicketsReport(ctx(true), {
      ...MARCO,
      ...PAGE,
      projectPlanId: outro.id,
    });
    expect(r.totals.created).toBe(0);
    expect(r.financial?.billableEstimatedAmountCents).toBe(0);
  });
});
