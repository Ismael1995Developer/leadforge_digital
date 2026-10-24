/**
 * GET /api/painel/tickets/[id]/historico — timeline do chamado (2E), contra
 * Postgres real. Só a sessão, o espaço ativo e a resposta de "pode ver
 * Financeiro?" são simulados; guard de Tickets, repositório e banco são os
 * de verdade.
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
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/financeiro/authz", () => ({ canReadFinance: vi.fn() }));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { canReadFinance } from "@backend/lib/financeiro/authz";
import type { TicketTimelineItem } from "@backend/lib/tickets/timeline";
import { GET } from "./route";

const TENANT = "leadforge";
const SPACE = "myfamily";
const USER = {
  id: `hist-user-${randomUUID().slice(0, 8)}`,
  role: "colaborador",
  spaces: [SPACE],
};
const SECRET_TOKEN = `tok-${randomUUID()}`;
const REQUESTER_EMAIL = `req-${randomUUID().slice(0, 8)}@example.test`;

const ids = {
  ticket: "",
  otherSpaceTicket: "",
  otherTenantTicket: "",
  task: "",
  client: "",
  run: "",
  technician: "",
};
let seq = 97_000 + Math.floor(Math.random() * 1000);

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

function get(id: string, view?: "requester") {
  const qs = view ? `?view=${view}` : "";
  return GET(
    new NextRequest(`http://localhost/api/painel/tickets/${id}/historico${qs}`),
    {
      params: Promise.resolve({ id }),
    },
  );
}

async function novoTicket(
  tenantId: string,
  space: string,
  clientId: string | null = null,
) {
  seq += 1;
  const t = await prisma.ticket.create({
    data: {
      tenantId,
      space,
      number: seq,
      code: `HIST-${seq}`,
      type: "suporte",
      subject: "<script>alert(1)</script> Falha no login",
      requesterName: "Maria Solicitante",
      requesterEmail: REQUESTER_EMAIL,
      priority: "HIGH",
      clientId,
      triageState: "READY",
      triagedAt: new Date("2026-09-01T13:00:00Z"),
      billingKind: "BILLABLE",
      billingDecisionAt: new Date("2026-09-01T13:00:00Z"),
      billingReason: "Fora do escopo — justificativa interna",
      hourlyRateCentsSnapshot: 18000,
      estimatedAmountCents: 36000,
    },
  });
  return t.id;
}

beforeAll(async () => {
  const tech = await prisma.user.create({
    data: {
      email: `hist-tech-${randomUUID().slice(0, 8)}@example.test`,
      name: "Técnica Sigilosa",
      password: "x",
    },
  });
  ids.technician = tech.id;
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `Cliente Hist ${randomUUID().slice(0, 6)}`,
    },
  });
  ids.client = client.id;
  ids.ticket = await novoTicket(TENANT, SPACE, client.id);
  ids.otherSpaceTicket = await novoTicket(TENANT, "marketing");
  ids.otherTenantTicket = await novoTicket(
    `outro-${randomUUID().slice(0, 6)}`,
    SPACE,
  );

  const task = await prisma.task.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: "Corrigir autenticação",
      status: "DONE",
      ticketId: ids.ticket,
      assigneeId: tech.id,
      startedAt: new Date("2026-09-01T14:00:00Z"),
      completedAt: new Date("2026-09-01T16:00:00Z"),
      completionReport: "Ajustado o fluxo de sessão.",
    },
  });
  ids.task = task.id;

  await prisma.taskTimeEntry.createMany({
    data: [
      {
        tenantId: TENANT,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN",
        performedById: tech.id,
        seconds: 3600,
        startedAt: new Date("2026-09-01T14:00:00Z"),
        endedAt: new Date("2026-09-01T15:00:00Z"),
      },
      {
        tenantId: TENANT,
        space: SPACE,
        taskId: task.id,
        executor: "AI",
        seconds: 9999,
        startedAt: new Date("2026-09-01T15:00:00Z"),
        endedAt: new Date("2026-09-01T17:46:39Z"),
      },
    ],
  });

  await prisma.commercialFlowEvent.createMany({
    data: [
      {
        tenantId: TENANT,
        space: SPACE,
        ticketId: ids.ticket,
        type: "ticket.created",
        message: "Chamado aberto pelo formulário público.",
        metadata: { source: "public" },
        createdAt: new Date("2026-09-01T12:00:00Z"),
      },
      {
        tenantId: TENANT,
        space: SPACE,
        ticketId: ids.ticket,
        type: "ticket.queue_entered",
        message: "Entrou na fila.",
        metadata: {
          slaClass: "STANDARD",
          slaStartDueAt: "2026-09-04T12:00:00.000Z",
          token: SECRET_TOKEN,
        },
        createdAt: new Date("2026-09-01T13:01:00Z"),
      },
      // Mesmo chamado, OUTRO espaço na trilha: nunca entra.
      {
        tenantId: TENANT,
        space: "marketing",
        ticketId: ids.ticket,
        type: "ticket.reopened",
        message: "Evento de outro espaço",
        metadata: {},
        createdAt: new Date("2026-09-01T13:02:00Z"),
      },
    ],
  });

  await prisma.ticketClosureCycle.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      ticketId: ids.ticket,
      cycle: 1,
      status: "ACCEPTED",
      reportSnapshot: [],
      requestedAt: new Date("2026-09-01T16:05:00Z"),
      requestedById: tech.id,
      deliveredAt: new Date("2026-09-01T16:06:00Z"),
      respondedAt: new Date("2026-09-02T10:00:00Z"),
      closedAt: new Date("2026-09-02T10:00:00Z"),
      closureReason: "REQUESTER_ACCEPTED",
      feedbackRating: 5,
      feedbackComment: "<img src=x onerror=alert(1)>",
      feedbackAt: new Date("2026-09-02T11:00:00Z"),
    },
  });

  await prisma.emailDeliveryQueue.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      eventKey: "ticket.closure_confirmation_requested",
      ticketId: ids.ticket,
      status: "SENT",
      scheduledFor: new Date("2026-09-01T16:05:00Z"),
      eventOccurredAt: new Date("2026-09-01T16:05:00Z"),
      idempotencyKey: `hist-${randomUUID()}`,
      payload: {
        subject: "Confirme",
        html: `<a href="https://x/?t=${SECRET_TOKEN}">ok</a>`,
      },
      recipientHint: { kind: "fixed", to: REQUESTER_EMAIL },
      sentAt: new Date("2026-09-01T16:06:00Z"),
    },
  });

  const run = await prisma.billingRun.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId: client.id,
      periodStartDate: "2026-09-01",
      periodEndDate: "2026-09-30",
      timezone: "America/Sao_Paulo",
      periodStart: new Date("2026-09-01T03:00:00Z"),
      periodEnd: new Date("2026-10-01T03:00:00Z"),
      status: "FINALIZED",
      finalizedAt: new Date("2026-09-30T20:00:00Z"),
    },
  });
  ids.run = run.id;
  await prisma.billingLine.create({
    data: {
      billingRunId: run.id,
      tenantId: TENANT,
      space: SPACE,
      clientId: client.id,
      sourceType: "TICKET_TIME",
      sourceId: `entry-${randomUUID()}`,
      ticketId: ids.ticket,
      taskId: task.id,
      performedById: tech.id,
      description: "Horas do chamado",
      workedSeconds: 3600,
      hourlyRateCents: 18000,
      rateSource: "TICKET_TRIAGE",
      amountCents: 18000,
      billable: true,
      sourceOccurredAt: new Date("2026-09-01T14:00:00Z"),
    },
  });
});

afterAll(async () => {
  const tickets = [
    ids.ticket,
    ids.otherSpaceTicket,
    ids.otherTenantTicket,
  ].filter(Boolean);
  await prisma.billingLine.deleteMany({ where: { billingRunId: ids.run } });
  await prisma.billingRun.deleteMany({ where: { id: ids.run } });
  await prisma.emailDeliveryQueue.deleteMany({
    where: { ticketId: { in: tickets } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: { ticketId: { in: tickets } },
  });
  await prisma.taskTimeEntry.deleteMany({ where: { taskId: ids.task } });
  await prisma.task.deleteMany({ where: { id: ids.task } });
  await prisma.ticket.deleteMany({ where: { id: { in: tickets } } });
  await prisma.client.deleteMany({ where: { id: ids.client } });
  await prisma.user.deleteMany({ where: { id: ids.technician } });
});

beforeEach(() => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(spacesServer.getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(canReadFinance).mockResolvedValue(false);
  sessao(USER);
});

async function itemsOf(res: Response): Promise<TicketTimelineItem[]> {
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: TicketTimelineItem[] }).items;
}

describe("GET /api/painel/tickets/[id]/historico", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await get(ids.ticket)).status).toBe(401);
  });

  it("chamado de outro espaço (IDOR pela URL): 404", async () => {
    expect((await get(ids.otherSpaceTicket)).status).toBe(404);
  });

  it("chamado de outro tenant no mesmo espaço: 404", async () => {
    expect((await get(ids.otherTenantTicket)).status).toBe(404);
  });

  it("espaço ativo trocado: o chamado some (404)", async () => {
    vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue("marketing");
    expect((await get(ids.ticket)).status).toBe(404);
  });

  it("timeline completa para a equipe, sem evento de outro espaço e só horas HUMANAS", async () => {
    const items = await itemsOf(await get(ids.ticket));
    const types = items.map((i) => i.type);
    expect(types).toEqual(
      expect.arrayContaining([
        "ticket.created",
        "ticket.queue_entered",
        "task.created",
        "task.started",
        "task.completed",
        "time.logged",
        "closure.requested",
        "closure.accepted",
        "feedback.received",
        "email.queue",
        "finance.classified",
      ]),
    );
    expect(items.some((i) => i.description === "Evento de outro espaço")).toBe(
      false,
    );
    const horas = items.filter((i) => i.type === "time.logged");
    expect(horas).toHaveLength(1);
    expect(horas[0].details[0]).toEqual({
      label: "Tempo",
      value: 3600,
      kind: "seconds",
    });
    expect(horas[0].actor).toBe("Técnica Sigilosa");
    const ordem = items.map((i) => Date.parse(i.occurredAt));
    expect([...ordem].sort((a, b) => a - b)).toEqual(ordem);
  });

  it("sem Financeiro: nenhum valor, nenhum fechamento", async () => {
    const res = await get(ids.ticket);
    const body = await res.json();
    expect(body.canSeeFinance).toBe(false);
    const items = body.items as TicketTimelineItem[];
    expect(
      items.flatMap((i) => i.details).some((d) => d.kind === "money"),
    ).toBe(false);
    expect(items.some((i) => i.source === "BILLING")).toBe(false);
  });

  it("com Financeiro: valores e fechamento aparecem", async () => {
    vi.mocked(canReadFinance).mockResolvedValue(true);
    const items = await itemsOf(await get(ids.ticket));
    const incl = items.find((i) => i.type === "finance.billing_included");
    expect(incl?.details).toEqual(
      expect.arrayContaining([{ label: "Valor", value: 18000, kind: "money" }]),
    );
    expect(items.some((i) => i.type === "finance.billing_finalized")).toBe(
      true,
    );
  });

  it("nunca expõe token, payload, destinatário nem metadata cru", async () => {
    vi.mocked(canReadFinance).mockResolvedValue(true);
    const raw = await (await get(ids.ticket)).text();
    expect(raw).not.toContain(SECRET_TOKEN);
    expect(raw).not.toContain(REQUESTER_EMAIL);
    expect(raw).not.toContain("recipientHint");
  });

  it("visão do solicitante: só o visível, sem autor, justificativa ou valor — mesmo com Financeiro", async () => {
    vi.mocked(canReadFinance).mockResolvedValue(true);
    const res = await get(ids.ticket, "requester");
    const body = await res.json();
    expect(body.view).toBe("requester");
    const items = body.items as TicketTimelineItem[];
    expect(
      items.every(
        (i) => i.visibility === "REQUESTER_VISIBLE" && i.actor === null,
      ),
    ).toBe(true);
    const raw = JSON.stringify(items);
    expect(raw).not.toContain("Técnica Sigilosa");
    expect(raw).not.toContain("justificativa interna");
    expect(raw).not.toContain("Corrigir autenticação");
    expect(items.some((i) => i.category === "FINANCE")).toBe(false);
    expect(
      items.flatMap((i) => i.details).some((d) => d.kind === "money"),
    ).toBe(false);
  });

  it("texto do usuário volta como DADO (a UI escapa): comentário preservado literalmente", async () => {
    const items = await itemsOf(await get(ids.ticket));
    const fb = items.find((i) => i.type === "feedback.received");
    expect(fb?.details[0]?.value).toBe("<img src=x onerror=alert(1)>");
  });
});
