/**
 * GET /api/painel/relatorios/helpdesk e /exportar (2E), contra Postgres real.
 * Simulados: sessão, espaço ativo e as respostas de permissão do Financeiro.
 * Guard de Tickets, read-model, fechamento por horas e auditoria são reais.
 * Período em 2031 para não cruzar com outros dados do banco de teste.
 */

import { randomUUID } from "crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({ getCurrentTenantId: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/financeiro/authz", () => ({
  canReadFinance: vi.fn(),
  canSeeFinanceSensitive: vi.fn(),
  requireFinance: vi.fn(),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { ForbiddenError } from "@backend/lib/api";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  canReadFinance,
  canSeeFinanceSensitive,
  requireFinance,
} from "@backend/lib/financeiro/authz";
import { GET as GET_REPORT } from "./route";
import { GET as GET_EXPORT } from "./exportar/route";
import {
  removeSeededUsers,
  seedAgencyUsers,
} from "../../../../../../../test/agency-tenant";

const TENANT = "leadforge";
const SPACE = "myfamily";
const OTHER_TENANT = `outro-${randomUUID().slice(0, 6)}`;
const USER = {
  id: `hd-user-${randomUUID().slice(0, 8)}`,
  role: "colaborador",
  spaces: [SPACE, "marketing"],
};
const FORMULA = '=HYPERLINK("http://evil.test") <script>alert(1)</script>';
const PERIOD = { from: "2031-03-01", to: "2031-03-31" };

const ids = {
  tech: "",
  clientA: "",
  clientB: "",
  ta1: "",
  ta2: "",
  tb: "",
  tMarketing: "",
  tOtherTenant: "",
  tasks: [] as string[],
  run: "",
};
let seq = 98_000 + Math.floor(Math.random() * 1000);
const at = (iso: string) => new Date(iso);

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

function qs(params: Record<string, string | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...PERIOD, ...params }))
    if (v) p.set(k, v);
  return p.toString();
}

async function report<T = Record<string, unknown>>(
  params: Record<string, string | undefined>,
) {
  const res = await GET_REPORT(
    new NextRequest(
      `http://localhost/api/painel/relatorios/helpdesk?${qs(params)}`,
    ),
  );
  return {
    res,
    body:
      res.status === 200
        ? ((await res.json()).report as T & ReportEnvelope)
        : null,
  };
}

function exportar(params: Record<string, string | undefined>) {
  return GET_EXPORT(
    new NextRequest(
      `http://localhost/api/painel/relatorios/helpdesk/exportar?${qs(params)}`,
    ),
  );
}

interface ReportEnvelope {
  secao: string;
  canSeeFinance: boolean;
  canSeeCost: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

async function ticket(opts: {
  tenantId?: string;
  space?: string;
  clientId: string;
  status: "OPEN" | "CLOSED";
  createdAt: string;
  queueEnteredAt?: string;
  slaStartDueAt?: string;
}) {
  seq += 1;
  const t = await prisma.ticket.create({
    data: {
      tenantId: opts.tenantId ?? TENANT,
      space: opts.space ?? SPACE,
      number: seq,
      code: `HD-${seq}`,
      type: "suporte",
      subject: `Chamado ${seq}`,
      requesterName: "Solicitante",
      requesterEmail: `hd-${seq}@example.test`,
      priority: "MEDIUM",
      status: opts.status,
      clientId: opts.clientId,
      triageState: "READY",
      billingKind: "BILLABLE",
      hourlyRateCentsSnapshot: 18000,
      createdAt: at(opts.createdAt),
      queueEnteredAt: opts.queueEnteredAt ? at(opts.queueEnteredAt) : null,
      slaStartDueAt: opts.slaStartDueAt ? at(opts.slaStartDueAt) : null,
    },
  });
  return t.id;
}

async function task(
  ticketId: string,
  space: string,
  startedAt: string,
  completedAt: string | null,
) {
  const k = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space,
      title: "Atender chamado",
      status: completedAt ? "DONE" : "IN_PROGRESS",
      ticketId,
      assigneeId: ids.tech,
      startedAt: at(startedAt),
      completedAt: completedAt ? at(completedAt) : null,
    },
  });
  ids.tasks.push(k.id);
  await prisma.ticket.update({
    where: { id: ticketId },
    data: { taskId: k.id },
  });
  return k.id;
}

beforeAll(async () => {
  await seedAgencyUsers([USER]);
  const tech = await prisma.user.create({
    data: {
      email: `hd-tech-${randomUUID().slice(0, 8)}@example.test`,
      name: "Técnico HD",
      password: "x",
    },
  });
  ids.tech = tech.id;
  const [a, b] = await Promise.all([
    prisma.client.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        companyName: `HD Cliente A ${seq}`,
      },
    }),
    prisma.client.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        companyName: `HD Cliente B ${seq}`,
      },
    }),
  ]);
  ids.clientA = a.id;
  ids.clientB = b.id;

  // Cliente A: um no prazo (encerrado), um com início estourado (aberto).
  ids.ta1 = await ticket({
    clientId: a.id,
    status: "CLOSED",
    createdAt: "2031-03-05T12:00:00Z",
    queueEnteredAt: "2031-03-05T12:00:00Z",
    slaStartDueAt: "2031-03-06T12:00:00Z",
  });
  ids.ta2 = await ticket({
    clientId: a.id,
    status: "OPEN",
    createdAt: "2031-03-06T12:00:00Z",
    queueEnteredAt: "2031-03-06T12:00:00Z",
    slaStartDueAt: "2031-03-07T12:00:00Z",
  });
  ids.tb = await ticket({
    clientId: b.id,
    status: "CLOSED",
    createdAt: "2031-03-10T12:00:00Z",
  });
  // Mesmo Cliente A em outro espaço e em outro tenant: nunca entram em myfamily.
  ids.tMarketing = await ticket({
    space: "marketing",
    clientId: a.id,
    status: "CLOSED",
    createdAt: "2031-03-05T12:00:00Z",
  });
  ids.tOtherTenant = await ticket({
    tenantId: OTHER_TENANT,
    clientId: a.id,
    status: "OPEN",
    createdAt: "2031-03-05T12:00:00Z",
  });

  const k1 = await task(
    ids.ta1,
    SPACE,
    "2031-03-06T10:00:00Z",
    "2031-03-06T14:00:00Z",
  );
  const k2 = await task(ids.ta2, SPACE, "2031-03-08T10:00:00Z", null);
  const km = await task(
    ids.tMarketing,
    "marketing",
    "2031-03-05T13:00:00Z",
    "2031-03-05T15:00:00Z",
  );

  const entry = (
    taskId: string,
    space: string,
    executor: "HUMAN" | "AI",
    seconds: number,
    start: string,
  ) => ({
    tenantId: TENANT,
    space,
    taskId,
    executor,
    performedById: executor === "HUMAN" ? ids.tech : null,
    seconds,
    startedAt: at(start),
    endedAt: new Date(at(start).getTime() + seconds * 1000),
  });
  await prisma.taskTimeEntry.createMany({
    data: [
      entry(k1, SPACE, "HUMAN", 3600, "2031-03-06T10:00:00Z"),
      entry(k1, SPACE, "AI", 9999, "2031-03-06T11:00:00Z"),
      entry(k2, SPACE, "HUMAN", 1800, "2031-03-08T10:00:00Z"),
      entry(km, "marketing", "HUMAN", 7777, "2031-03-05T13:00:00Z"),
    ],
  });
  const k1Entry = await prisma.taskTimeEntry.findFirstOrThrow({
    where: { taskId: k1, executor: "HUMAN" },
    select: { id: true },
  });

  await prisma.ticketClosureCycle.createMany({
    data: [
      {
        tenantId: TENANT,
        space: SPACE,
        ticketId: ids.ta1,
        cycle: 1,
        status: "CONTESTED",
        reportSnapshot: [],
        requestedAt: at("2031-03-06T15:00:00Z"),
        requestedById: ids.tech,
        respondedAt: at("2031-03-07T10:00:00Z"),
        contestReason: FORMULA,
        reopenSlaDueAt: at("2031-03-09T12:00:00Z"),
        managerDecision: "CONFIRM_REOPEN",
        managerDecisionAt: at("2031-03-07T11:00:00Z"),
      },
      {
        tenantId: TENANT,
        space: SPACE,
        ticketId: ids.ta1,
        cycle: 2,
        status: "AUTO_CLOSED",
        reportSnapshot: [],
        requestedAt: at("2031-03-08T12:00:00Z"),
        requestedById: ids.tech,
        closedAt: at("2031-03-10T12:00:00Z"),
        closureReason: "NO_REQUESTER_RESPONSE",
      },
      {
        tenantId: TENANT,
        space: SPACE,
        ticketId: ids.tb,
        cycle: 1,
        status: "ACCEPTED",
        reportSnapshot: [],
        requestedAt: at("2031-03-10T13:00:00Z"),
        requestedById: ids.tech,
        respondedAt: at("2031-03-11T10:00:00Z"),
        closedAt: at("2031-03-11T10:00:00Z"),
        closureReason: "REQUESTER_ACCEPTED",
        feedbackRating: 4,
        feedbackComment: "Resolvido",
        feedbackAt: at("2031-03-11T10:05:00Z"),
      },
      {
        tenantId: TENANT,
        space: "marketing",
        ticketId: ids.tMarketing,
        cycle: 1,
        status: "ACCEPTED",
        reportSnapshot: [],
        requestedAt: at("2031-03-05T16:00:00Z"),
        requestedById: ids.tech,
        respondedAt: at("2031-03-06T10:00:00Z"),
        closedAt: at("2031-03-06T10:00:00Z"),
        closureReason: "REQUESTER_ACCEPTED",
        feedbackRating: 1,
        feedbackAt: at("2031-03-06T10:05:00Z"),
      },
    ],
  });

  const run = await prisma.billingRun.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId: a.id,
      periodStartDate: "2031-03-01",
      periodEndDate: "2031-03-31",
      timezone: "America/Sao_Paulo",
      periodStart: at("2031-03-01T03:00:00Z"),
      periodEnd: at("2031-04-01T03:00:00Z"),
      status: "FINALIZED",
      finalizedAt: at("2031-03-31T20:00:00Z"),
    },
  });
  ids.run = run.id;
  const line = {
    billingRunId: run.id,
    tenantId: TENANT,
    space: SPACE,
    clientId: a.id,
    performedById: ids.tech,
    workedSeconds: 3600,
    hourlyRateCents: 18000,
    rateSource: "TICKET_TRIAGE" as const,
    billable: true,
    sourceOccurredAt: at("2031-03-06T10:00:00Z"),
  };
  await prisma.billingLine.createMany({
    data: [
      {
        ...line,
        sourceType: "TICKET_TIME",
        sourceId: k1Entry.id,
        ticketId: ids.ta1,
        taskId: k1,
        description: "Horas do chamado",
        amountCents: 18000,
      },
      // Hora de PROJETO no mesmo fechamento: o relatório do Help Desk ignora.
      {
        ...line,
        sourceType: "PROJECT_TIME",
        sourceId: `proj-${randomUUID()}`,
        description: "Horas de projeto",
        amountCents: 99900,
      },
    ],
  });
});

afterAll(async () => {
  await removeSeededUsers([USER].map((u) => u.id));
  const tickets = [
    ids.ta1,
    ids.ta2,
    ids.tb,
    ids.tMarketing,
    ids.tOtherTenant,
  ].filter(Boolean);
  await prisma.billingLine.deleteMany({ where: { billingRunId: ids.run } });
  await prisma.billingRun.deleteMany({ where: { id: ids.run } });
  await prisma.ticketClosureCycle.deleteMany({
    where: { ticketId: { in: tickets } },
  });
  await prisma.taskTimeEntry.deleteMany({
    where: { taskId: { in: ids.tasks } },
  });
  await prisma.task.deleteMany({ where: { id: { in: ids.tasks } } });
  await prisma.ticket.deleteMany({ where: { id: { in: tickets } } });
  await prisma.client.deleteMany({
    where: { id: { in: [ids.clientA, ids.clientB] } },
  });
  await prisma.userActivityEvent.deleteMany({ where: { userId: USER.id } });
  await prisma.user.deleteMany({ where: { id: ids.tech } });
});

beforeEach(() => {
  vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT);
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(spacesServer.getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(canReadFinance).mockResolvedValue(false);
  vi.mocked(canSeeFinanceSensitive).mockResolvedValue(false);
  vi.mocked(requireFinance).mockRejectedValue(
    new ForbiddenError("Sem acesso ao Financeiro."),
  );
  sessao(USER);
});

function grantFinance(sensitive: boolean) {
  vi.mocked(canReadFinance).mockResolvedValue(true);
  vi.mocked(canSeeFinanceSensitive).mockResolvedValue(sensitive);
  vi.mocked(requireFinance).mockResolvedValue({
    sensitive,
  } as unknown as Awaited<ReturnType<typeof requireFinance>>);
}

describe("GET /api/painel/relatorios/helpdesk — acesso e escopo", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await report({ secao: "geral" })).res.status).toBe(401);
  });

  it("seção inválida: 400", async () => {
    expect((await report({ secao: "tudo" })).res.status).toBe(400);
  });

  it("visão geral do Cliente A: só myfamily/leadforge, horas só HUMANAS", async () => {
    const { body } = await report({ secao: "geral", clientId: ids.clientA });
    expect(body?.data.tickets).toMatchObject({
      created: 2,
      open: 1,
      closed: 1,
    });
    expect(body?.data.outsideSla).toBe(1);
    expect(body?.data.humanSeconds).toBe(5400);
    expect(body?.data.finance).toBeNull();
    expect(body?.canSeeFinance).toBe(false);
  });

  it("tenant da sessão diferente não muda o dono dos Tickets (constante leadforge)", async () => {
    vi.mocked(getCurrentTenantId).mockResolvedValue(OTHER_TENANT);
    const { body } = await report({ secao: "geral", clientId: ids.clientA });
    expect(body?.data.tickets.created).toBe(2);
  });

  it("espaço ativo trocado: só o chamado do outro espaço", async () => {
    vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue("marketing");
    vi.mocked(spacesServer.getActiveSpace).mockResolvedValue(
      getSpace("marketing"),
    );
    const { body } = await report({ secao: "geral", clientId: ids.clientA });
    expect(body?.data.tickets.created).toBe(1);
    expect(body?.data.humanSeconds).toBe(7777);
  });

  it("filtro de outro Cliente não vaza dados do Cliente A", async () => {
    const { body } = await report({ secao: "geral", clientId: ids.clientB });
    expect(body?.data.tickets).toMatchObject({ created: 1, closed: 1 });
    expect(body?.data.humanSeconds).toBe(0);
  });
});

describe("Seções", () => {
  it("SLA: original e reabertura separados; novo parecer no prazo cumpre", async () => {
    const { body } = await report({ secao: "sla", clientId: ids.clientA });
    expect(body?.data.start).toMatchObject({
      met: 1,
      breached: 1,
      metPercent: 50,
    });
    expect(body?.data.reopen).toMatchObject({ met: 1, breached: 0 });
    expect(body?.data.timeToReport).toMatchObject({
      measured: 1,
      withoutReport: 1,
    });
    expect(body?.data.breaches).toEqual([
      expect.objectContaining({
        ticketId: ids.ta2,
        kind: "START",
        outcome: "BREACHED",
      }),
    ]);
  });

  it("encerramentos: sem resposta não é aceite; motivo volta como texto livre", async () => {
    const { body } = await report({
      secao: "encerramentos",
      clientId: ids.clientA,
    });
    expect(body?.data.summary).toMatchObject({
      accepted: 0,
      noResponse: 1,
      contested: 1,
      managerConfirmedReopen: 1,
      contestPercent: 100,
    });
    expect(body?.data.contestations[0].reason).toBe(FORMULA);
  });

  it("avaliações: ausente não é inferida; outro espaço não entra na média", async () => {
    const a = await report({ secao: "avaliacoes", clientId: ids.clientA });
    expect(a.body?.data.summary).toMatchObject({ count: 0, average: null });
    expect(a.body?.data.withoutRating).toBe(1);

    const all = await report({ secao: "avaliacoes" });
    expect(all.body?.data.summary).toMatchObject({ count: 1, average: 4 });
  });

  it("por Cliente: só clientes do escopo, sem colunas de valor sem Financeiro", async () => {
    const { body } = await report({ secao: "clientes" });
    const rows = body?.data.rows as Array<Record<string, unknown>>;
    expect(rows.map((r) => r.clientId).sort()).toEqual(
      [ids.clientA, ids.clientB].sort(),
    );
    const a = rows.find((r) => r.clientId === ids.clientA);
    expect(a).toMatchObject({ created: 2, outsideSla: 1, humanSeconds: 5400 });
    expect(a).not.toHaveProperty("toBillAmountCents");
  });

  it("por responsável: horas reais apontadas, sem estimativa", async () => {
    const { body } = await report({ secao: "responsaveis" });
    const tech = (body?.data.rows as Array<Record<string, unknown>>).find(
      (r) => r.userId === ids.tech,
    );
    expect(tech).toMatchObject({
      name: "Técnico HD",
      assigned: 2,
      open: 1,
      closed: 1,
      tasksCompleted: 1,
    });
    expect(tech?.humanSeconds).toBe(5400);
    const none = (body?.data.rows as Array<Record<string, unknown>>).find(
      (r) => r.userId === null,
    );
    expect(none).toMatchObject({ name: "Sem responsável", assigned: 1 });
  });
});

describe("Financeiro", () => {
  it("seção Horas e Financeiro sem Financeiro/read: 403", async () => {
    expect((await report({ secao: "financeiro" })).res.status).toBe(403);
  });

  it("com Financeiro sem sensível: faturado só de horas de chamado, sem custo", async () => {
    grantFinance(false);
    const { body } = await report({
      secao: "financeiro",
      clientId: ids.clientA,
    });
    // Fechamento FINALIZED sem cobrança: a faturar, nunca faturado.
    expect(body?.data.cards.finalizedAmountCents).toBe(18000);
    expect(body?.data.cards.billedAmountCents).toBe(0);
    expect(body?.data.cards.laborCostCents).toBeNull();
    expect(body?.data.cards.marginCents).toBeNull();
    expect(body?.canSeeCost).toBe(false);
  });

  it("visão geral com Financeiro: cartões de valor; por Cliente ganha colunas", async () => {
    grantFinance(false);
    const geral = await report({ secao: "geral", clientId: ids.clientA });
    expect(geral.body?.data.finance?.finalizedAmountCents).toBe(18000);
    expect(geral.body?.data.finance?.billedAmountCents).toBe(0);
    const clientes = await report({ secao: "clientes" });
    const a = (clientes.body?.data.rows as Array<Record<string, unknown>>).find(
      (r) => r.clientId === ids.clientA,
    );
    expect(a?.finalizedAmountCents).toBe(18000);
    expect(a?.billedAmountCents).toBe(0);
  });
});

describe("GET /api/painel/relatorios/helpdesk/exportar", () => {
  it("CSV com fórmula neutralizada, no-store e auditoria", async () => {
    const res = await exportar({
      secao: "encerramentos",
      clientId: ids.clientA,
      formato: "csv",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(res.headers.get("Content-Disposition")).toContain(
      "helpdesk-encerramentos-2031-03-01-2031-03-31",
    );
    const csv = await res.text();
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toMatch(/(^|[;,\n])"?=HYPERLINK/);

    const ev = await prisma.userActivityEvent.findFirst({
      where: {
        userId: USER.id,
        type: "REPORT_EXPORTED",
        entity: "HelpdeskReport",
      },
      orderBy: { createdAt: "desc" },
    });
    expect(ev?.tenantId).toBe(TENANT);
    expect(ev?.space).toBe(SPACE);
    expect(JSON.stringify(ev?.changes)).toContain("encerramentos");
    expect(JSON.stringify(ev?.changes)).not.toContain("HYPERLINK");
  });

  it("exportar Financeiro sem permissão: 403 e nada registrado", async () => {
    const before = await prisma.userActivityEvent.count({
      where: { userId: USER.id },
    });
    const res = await exportar({ secao: "financeiro", formato: "csv" });
    expect(res.status).toBe(403);
    expect(
      await prisma.userActivityEvent.count({ where: { userId: USER.id } }),
    ).toBe(before);
  });

  it("XLSX da visão geral sai como planilha", async () => {
    grantFinance(false);
    const res = await exportar({
      secao: "geral",
      clientId: ids.clientA,
      formato: "xlsx",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("spreadsheetml");
  });
});
