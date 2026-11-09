/**
 * Hora de Projeto × Hora de Chamado contra Postgres real (TEST_DATABASE_URL).
 *
 * Cada teste monta um tenant próprio com um Client, um projeto HOURLY (2h em
 * setembro) e um chamado faturável com snapshot de R$ 200/h (1h). O
 * BillableRate SPACE legado (R$ 90/h) existe sempre, para provar quando ele
 * vale e quando é ignorado.
 *
 * Como rodar: npm run test -- faturamento-horas/default-rates.integration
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
import { FaturamentoHorasController } from "@backend/financeiro/faturamento-horas.controller";
import {
  createBillingRun,
  finalizeBillingRun,
  getBillingRun,
  previewBillingRun,
  setDefaultHourlyRates,
} from "./repository";
import type { HourlyBillingScope } from "./types";
import { nestAsJson } from "../../../../test/nest-as-response";

const fh = new FaturamentoHorasController();
const configGet = () => nestAsJson(() => fh.lerConfiguracao());
const configPut = (req: NextRequest) =>
  nestAsJson(async () => fh.atualizarConfiguracao(await req.json()));

const SPACE = "marketing";
const HOUR = 3600;
const JAN = new Date("2026-01-01T00:00:00Z");

let TENANT = "";
let scope: HourlyBillingScope;
const actor = { id: null, name: "Teste" };
const extraTenants: string[] = [];

interface Fixture {
  client: string;
  plan: string;
  taskProject: string;
  taskTicket: string;
  ticket: string;
  executor: string;
}
let fx: Fixture;

const sept = () => ({
  clientId: fx.client,
  startDate: "2026-09-01",
  endDate: "2026-09-30",
});

async function entry(taskId: string, startedAtIso: string, seconds: number) {
  const startedAt = new Date(startedAtIso);
  return prisma.taskTimeEntry.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      taskId,
      executor: "HUMAN",
      seconds,
      regularSeconds: seconds,
      overtimeSeconds: 0,
      startedAt,
      endedAt: new Date(startedAt.getTime() + seconds * 1000),
      performedById: fx.executor,
    },
  });
}

async function rate(
  data: Partial<{
    scope: "TASK" | "CONTRACT" | "CLIENT" | "USER_SPACE" | "SPACE";
    taskId: string;
    contractId: string;
    clientId: string;
    userId: string;
  }> & { cents: number },
) {
  const { cents, ...rest } = data;
  await prisma.billableRate.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      scope: rest.scope ?? "SPACE",
      taskId: rest.taskId ?? null,
      contractId: rest.contractId ?? null,
      clientId: rest.clientId ?? null,
      userId: rest.userId ?? null,
      billableCentsPerHour: cents,
      effectiveFrom: JAN,
    },
  });
}

async function projectLines() {
  const p = await previewBillingRun(scope, sept());
  return p.lines.filter((l) => l.sourceType === "PROJECT_TIME");
}

beforeEach(async () => {
  TENANT = `dr-${randomUUID().slice(0, 8)}`;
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
  const client = await prisma.client.create({
    data: { tenantId: TENANT, space: SPACE, companyName: "Cliente Taxas" },
  });
  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      name: "Projeto Taxas",
      clientId: client.id,
      billingModel: "HOURLY",
      startDate: new Date("2026-08-01T12:00:00Z"),
      endDate: new Date("2026-12-01T12:00:00Z"),
    },
  });
  const number = 800000 + Math.floor(Math.random() * 90000);
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      number,
      code: `DR-${number}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `solicitante-${number}@exemplo.test`,
      clientId: client.id,
      billingKind: "BILLABLE",
      // Chamado só cobra encerrado; competência = mês do encerramento.
      status: "CLOSED",
      closedAt: new Date("2026-09-28T15:00:00Z"),
      closureReason: "REQUESTER_ACCEPTED",
      hourlyRateCentsSnapshot: 20000,
    },
  });
  const taskProject = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Tarefa de projeto",
      projectPlanId: plan.id,
    },
  });
  const taskTicket = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Tarefa do chamado",
      ticketId: ticket.id,
    },
  });
  fx = {
    client: client.id,
    plan: plan.id,
    taskProject: taskProject.id,
    taskTicket: taskTicket.id,
    ticket: ticket.id,
    executor: executor.id,
  };

  await rate({ scope: "SPACE", cents: 9000 });
  await entry(fx.taskProject, "2026-09-10T13:00:00Z", 2 * HOUR);
  await entry(fx.taskTicket, "2026-09-11T13:00:00Z", 1 * HOUR);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const tenantId of [TENANT, ...extraTenants.splice(0)]) {
    const where = { tenantId };
    await prisma.billingLine.deleteMany({ where });
    await prisma.billingRun.deleteMany({ where });
    await prisma.taskTimeEntry.deleteMany({ where });
    await prisma.billableRate.deleteMany({ where });
    await prisma.task.deleteMany({ where });
    await prisma.ticket.deleteMany({ where });
    await prisma.contract.deleteMany({ where });
    await prisma.projectPlan.deleteMany({ where });
    await prisma.client.deleteMany({ where });
    await prisma.pricingSettings.deleteMany({ where });
    await prisma.userActivityEvent.deleteMany({ where });
    const members = await prisma.tenantMembership.findMany({
      where,
      select: { userId: true },
    });
    await prisma.tenantMembership.deleteMany({ where });
    await prisma.user.deleteMany({
      where: { id: { in: members.map((m) => m.userId) } },
    });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
  }
  await prisma.user.deleteMany({ where: { id: fx.executor } });
});

describe("valores padrão independentes", () => {
  it("project default R$150 e ticket default R$200 são gravados em centavos, separados", async () => {
    const saved = await setDefaultHourlyRates(scope, actor, {
      projectHourlyRateCents: 15000,
      ticketHourlyRateCents: 20000,
    });
    expect(saved).toEqual({
      projectHourlyRateCents: 15000,
      ticketHourlyRateCents: 20000,
    });
    const row = await prisma.pricingSettings.findUniqueOrThrow({
      where: { tenantId_space: { tenantId: TENANT, space: SPACE } },
    });
    expect(row.projectHourlyRateCents).toBe(15000);
    expect(row.ticketHourlyRateCents).toBe(20000);
  });

  it("PROJECT_TIME usa a Hora de Projeto (150) em vez do legado; TICKET_TIME usa o snapshot (200), nunca a Hora de Chamado", async () => {
    await setDefaultHourlyRates(scope, actor, {
      projectHourlyRateCents: 15000,
      ticketHourlyRateCents: 30000,
    });
    const p = await previewBillingRun(scope, sept());
    const project = p.lines.filter((l) => l.sourceType === "PROJECT_TIME");
    const ticket = p.lines.filter((l) => l.sourceType === "TICKET_TIME");

    expect(project).toHaveLength(1);
    expect(project[0].hourlyRateCents).toBe(15000);
    expect(project[0].rateSource).toBe("PROJECT_DEFAULT");
    expect(project[0].amountCents).toBe(30000);
    expect(ticket).toHaveLength(1);
    expect(ticket[0].hourlyRateCents).toBe(20000);
    expect(ticket[0].rateSource).toBe("TICKET_TRIAGE");
    expect(ticket[0].amountCents).toBe(20000);
  });

  it("sem Hora de Projeto (null ou 0), o BillableRate SPACE legado continua valendo", async () => {
    let [line] = await projectLines();
    expect(line.hourlyRateCents).toBe(9000);
    expect(line.rateSource).toBe("SPACE");

    await setDefaultHourlyRates(scope, actor, { projectHourlyRateCents: 0 });
    [line] = await projectLines();
    expect(line.hourlyRateCents).toBe(9000);
    expect(line.rateSource).toBe("SPACE");
  });

  it("Hora de Chamado sozinha nunca precifica hora de projeto", async () => {
    await prisma.billableRate.deleteMany({ where: { tenantId: TENANT } });
    await setDefaultHourlyRates(scope, actor, { ticketHourlyRateCents: 20000 });
    const p = await previewBillingRun(scope, sept());
    expect(p.lines.some((l) => l.sourceType === "PROJECT_TIME")).toBe(false);
    expect(p.warnings.excluded).toEqual([
      { reason: "NO_RATE", count: 1, seconds: 2 * HOUR },
    ]);
  });
});

describe("hierarquia: taxa específica vence a Hora de Projeto", () => {
  beforeEach(async () => {
    await setDefaultHourlyRates(scope, actor, {
      projectHourlyRateCents: 15000,
    });
  });

  it("Task vence", async () => {
    await rate({ scope: "TASK", taskId: fx.taskProject, cents: 11000 });
    const [line] = await projectLines();
    expect([line.hourlyRateCents, line.rateSource]).toEqual([11000, "TASK"]);
  });

  it("Contract vence", async () => {
    const contract = await prisma.contract.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: fx.client,
        title: "Contrato Taxas",
        duration: "MONTHLY",
        startDate: JAN,
        endDate: new Date("2026-12-31T00:00:00Z"),
        content: "x",
      },
    });
    await prisma.task.update({
      where: { id: fx.taskProject },
      data: { contractId: contract.id },
    });
    await rate({ scope: "CONTRACT", contractId: contract.id, cents: 12000 });
    const [line] = await projectLines();
    expect([line.hourlyRateCents, line.rateSource]).toEqual([
      12000,
      "CONTRACT",
    ]);
  });

  it("Client vence", async () => {
    await rate({ scope: "CLIENT", clientId: fx.client, cents: 13000 });
    const [line] = await projectLines();
    expect([line.hourlyRateCents, line.rateSource]).toEqual([13000, "CLIENT"]);
  });

  it("Colaborador vence", async () => {
    await rate({ scope: "USER_SPACE", userId: fx.executor, cents: 14000 });
    const [line] = await projectLines();
    expect([line.hourlyRateCents, line.rateSource]).toEqual([
      14000,
      "USER_SPACE",
    ]);
  });
});

describe("sem mudança histórica", () => {
  it("alterar a Hora de Projeto depois não mexe na BillingLine congelada; fechamento mistura Projeto + Chamado", async () => {
    await setDefaultHourlyRates(scope, actor, {
      projectHourlyRateCents: 15000,
    });
    const run = await createBillingRun(scope, sept(), actor);
    await finalizeBillingRun(scope, run!.id, actor);

    await setDefaultHourlyRates(scope, actor, {
      projectHourlyRateCents: 30000,
      ticketHourlyRateCents: 30000,
    });

    const detail = await getBillingRun(scope, run!.id);
    const project = detail.lines.find((l) => l.sourceType === "PROJECT_TIME");
    const ticket = detail.lines.find((l) => l.sourceType === "TICKET_TIME");
    expect(project?.hourlyRateCents).toBe(15000);
    expect(project?.rateSource).toBe("PROJECT_DEFAULT");
    expect(project?.amountCents).toBe(30000);
    expect(ticket?.hourlyRateCents).toBe(20000);
    expect(ticket?.rateSource).toBe("TICKET_TRIAGE");
    expect(detail.projectAmountCents).toBe(30000);
    expect(detail.ticketAmountCents).toBe(20000);
    expect(detail.totalAmountCents).toBe(50000);
    expect(detail.status).toBe("FINALIZED");

    const snapshot = await prisma.ticket.findUniqueOrThrow({
      where: { id: fx.ticket },
    });
    expect(snapshot.hourlyRateCentsSnapshot).toBe(20000);
  });
});

describe("escopo tenant + espaço", () => {
  it("Hora de Projeto de outro espaço não vale aqui", async () => {
    await prisma.pricingSettings.create({
      data: { tenantId: TENANT, space: "solar", projectHourlyRateCents: 99900 },
    });
    const [line] = await projectLines();
    expect([line.hourlyRateCents, line.rateSource]).toEqual([9000, "SPACE"]);
  });

  it("Hora de Projeto de outro tenant não vale aqui", async () => {
    const outro = `dr-outro-${randomUUID().slice(0, 6)}`;
    extraTenants.push(outro);
    await prisma.tenant.create({
      data: { id: outro, slug: outro, name: outro },
    });
    await prisma.pricingSettings.create({
      data: { tenantId: outro, space: SPACE, projectHourlyRateCents: 88800 },
    });
    const [line] = await projectLines();
    expect([line.hourlyRateCents, line.rateSource]).toEqual([9000, "SPACE"]);
  });
});

type Perfil = "colaborador" | "admin";

async function login(perfil: Perfil) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Pessoa",
      role: perfil,
      spaces: [SPACE],
    },
  });
  await prisma.tenantMembership.create({
    data: { tenantId: TENANT, userId: user.id, role: "member", active: true },
  });
  vi.mocked(auth).mockResolvedValue({
    user: { id: user.id, role: user.role, name: user.name, tenantId: TENANT },
  } as unknown as Awaited<ReturnType<typeof auth>>);
  return user;
}

const put = (body: unknown) =>
  configPut(
    new NextRequest(
      "http://localhost/api/painel/financeiro/faturamento-horas/configuracao",
      { method: "PUT", body: JSON.stringify(body) },
    ),
  );

describe("rota de configuração — RBAC e escopo da sessão", () => {
  it("colaborador não lê nem grava (403) e nada muda", async () => {
    await login("colaborador");
    expect((await configGet()).status).toBe(403);
    expect((await put({ projectHourlyRateCents: 15000 })).status).toBe(403);
    const row = await prisma.pricingSettings.findUnique({
      where: { tenantId_space: { tenantId: TENANT, space: SPACE } },
    });
    expect(row?.projectHourlyRateCents ?? null).toBeNull();
  });

  it("admin grava, reabre e limpa com null; a trilha registra a mudança", async () => {
    await login("admin");
    const res = await put({
      projectHourlyRateCents: 15000,
      ticketHourlyRateCents: 20000,
    });
    expect(res.status).toBe(200);
    const reopened = await (await configGet()).json();
    expect(reopened).toMatchObject({
      monthlyDraft: false,
      projectHourlyRateCents: 15000,
      ticketHourlyRateCents: 20000,
    });

    const cleared = await (await put({ ticketHourlyRateCents: null })).json();
    expect(cleared.projectHourlyRateCents).toBe(15000);
    expect(cleared.ticketHourlyRateCents).toBeNull();

    const events = await prisma.userActivityEvent.count({
      where: { tenantId: TENANT, entity: "PricingSettings" },
    });
    expect(events).toBe(2);
  });

  it("tenantId/space no body são recusados; negativos e fracionados também", async () => {
    await login("admin");
    const outro = `dr-alvo-${randomUUID().slice(0, 6)}`;
    for (const body of [
      { projectHourlyRateCents: 15000, tenantId: outro },
      { projectHourlyRateCents: 15000, space: "solar" },
      { projectHourlyRateCents: -1 },
      { ticketHourlyRateCents: 150.5 },
      { ticketHourlyRateCents: "15000" },
      {},
    ]) {
      expect((await put(body)).status).toBe(400);
    }
    expect(
      await prisma.pricingSettings.count({
        where: {
          OR: [{ tenantId: outro }, { tenantId: TENANT, space: "solar" }],
        },
      }),
    ).toBe(0);
    const row = await prisma.pricingSettings.findUnique({
      where: { tenantId_space: { tenantId: TENANT, space: SPACE } },
    });
    expect(row?.projectHourlyRateCents ?? null).toBeNull();
  });

  it("o toggle do rascunho mensal continua funcionando pelo mesmo PUT", async () => {
    await login("admin");
    const res = await put({ enabled: false });
    expect(res.status).toBe(200);
    expect((await res.json()).monthlyDraft).toBe(false);
  });
});
