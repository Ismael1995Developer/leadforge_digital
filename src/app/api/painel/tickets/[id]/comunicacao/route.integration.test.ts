/**
 * /api/painel/tickets/[id]/comunicacao (2E), contra Postgres real.
 * Simulados: sessão, espaço ativo, horário comercial e o `sendEmail` — nenhum
 * SMTP é tocado. Guard, fila (`EmailDeliveryQueue`), trilha e worker são reais.
 */

import { randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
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
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});
vi.mock("@backend/lib/email/business-hours", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/business-hours")>();
  return { ...actual, evaluateBusinessHours: vi.fn() };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { sendEmail } from "@backend/lib/email/sender";
import { evaluateBusinessHours } from "@backend/lib/email/business-hours";
import { GET, POST } from "./route";

const TENANT = "leadforge";
const SPACE = "myfamily";
const ADMIN = {
  id: `comm-admin-${randomUUID().slice(0, 8)}`,
  role: "admin",
  spaces: [SPACE],
};
const COLAB = {
  id: `comm-colab-${randomUUID().slice(0, 8)}`,
  role: "colaborador",
  spaces: [SPACE],
};
const REQUESTER_EMAIL = `req-${randomUUID().slice(0, 8)}@example.test`;
const NEXT_OPENING = new Date("2031-01-06T12:00:00Z");

const ids = { ticket: "", noEmail: "", otherSpace: "", otherTenant: "" };
let seq = 99_000 + Math.floor(Math.random() * 900);

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (id: string) =>
  GET(
    new NextRequest(`http://localhost/api/painel/tickets/${id}/comunicacao`),
    params(id),
  );
const post = (id: string, body: unknown) =>
  POST(
    new NextRequest(`http://localhost/api/painel/tickets/${id}/comunicacao`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
    params(id),
  );

const send = (over: Record<string, unknown> = {}) => ({
  action: "send",
  templateId: "mensagem_livre",
  subject: "Atualização do chamado {{ticket.protocol}}",
  body: "Olá, {{ticket.requesterName}}.\n\n<script>alert(1)</script>",
  requestId: randomUUID(),
  ...over,
});

async function novoTicket(tenantId: string, space: string, email: string) {
  seq += 1;
  const t = await prisma.ticket.create({
    data: {
      tenantId,
      space,
      number: seq,
      code: `COMM-${seq}`,
      type: "suporte",
      subject: "Falha no login",
      requesterName: "<b>Maria</b>",
      requesterEmail: email,
      priority: "HIGH",
      status: "IN_PROGRESS",
    },
  });
  return t.id;
}

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: ADMIN.id,
      email: `${ADMIN.id}@example.test`,
      name: "Admin Comunicação",
      password: "x",
    },
  });
  ids.ticket = await novoTicket(TENANT, SPACE, REQUESTER_EMAIL);
  ids.noEmail = await novoTicket(TENANT, SPACE, "sem-email-valido");
  ids.otherSpace = await novoTicket(TENANT, "marketing", REQUESTER_EMAIL);
  ids.otherTenant = await novoTicket(
    `outro-${randomUUID().slice(0, 6)}`,
    SPACE,
    REQUESTER_EMAIL,
  );
});

afterAll(async () => {
  const tickets = Object.values(ids).filter(Boolean);
  await prisma.emailDeliveryQueue.deleteMany({
    where: { ticketId: { in: tickets } },
  });
  await prisma.commercialFlowEvent.deleteMany({
    where: { ticketId: { in: tickets } },
  });
  await prisma.ticket.deleteMany({ where: { id: { in: tickets } } });
  await prisma.user.deleteMany({ where: { id: ADMIN.id } });
});

beforeEach(() => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(spacesServer.getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(evaluateBusinessHours).mockResolvedValue({
    open: false,
    nextOpening: NEXT_OPENING,
    timezone: "America/Sao_Paulo",
  });
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true, messageId: "mock" });
  sessao(ADMIN);
});

afterEach(() => vi.restoreAllMocks());

async function queueRows(ticketId: string) {
  return prisma.emailDeliveryQueue.findMany({
    where: { ticketId, eventKey: "ticket.client_response" },
  });
}

describe("acesso e escopo", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await get(ids.ticket)).status).toBe(401);
  });

  it("colaborador lê o histórico, mas não pode enviar (403)", async () => {
    sessao(COLAB);
    const res = await get(ids.ticket);
    expect(res.status).toBe(200);
    expect((await res.json()).canSend).toBe(false);
    expect((await post(ids.ticket, send())).status).toBe(403);
    expect(await queueRows(ids.ticket)).toHaveLength(0);
  });

  it("chamado de outro espaço ou tenant: 404 no envio e na leitura", async () => {
    for (const id of [ids.otherSpace, ids.otherTenant]) {
      expect((await get(id)).status).toBe(404);
      expect((await post(id, send())).status).toBe(404);
    }
    expect(vi.mocked(sendEmail)).not.toHaveBeenCalled();
  });
});

describe("validação", () => {
  it("campos de destinatário/cabeçalho no corpo são recusados (strict)", async () => {
    for (const extra of [
      { to: "x@evil.test" },
      { cc: ["x@evil.test"] },
      { replyTo: "x@evil.test" },
      { headers: {} },
    ]) {
      expect((await post(ids.ticket, send(extra))).status).toBe(400);
    }
    expect(await queueRows(ids.ticket)).toHaveLength(0);
  });

  it("variável fora da allowlist e modelo inexistente: 400, nada enfileirado", async () => {
    expect(
      (await post(ids.ticket, send({ body: "{{ticket.requesterEmail}}" })))
        .status,
    ).toBe(400);
    expect(
      (await post(ids.ticket, send({ templateId: "nao-existe" }))).status,
    ).toBe(400);
    expect(
      (await post(ids.ticket, send({ subject: "Oi\r\nBcc: x@evil.test" })))
        .status,
    ).toBe(400);
    expect(await queueRows(ids.ticket)).toHaveLength(0);
  });

  it("solicitante sem e-mail válido: 400", async () => {
    expect((await post(ids.noEmail, send())).status).toBe(400);
  });
});

describe("prévia e envio", () => {
  it("prévia troca variáveis, não grava nada e não expõe o e-mail inteiro", async () => {
    const res = await post(ids.ticket, {
      action: "preview",
      templateId: "recebimento",
      subject: "Chamado {{ticket.protocol}} recebido",
      body: "Olá, {{ticket.requesterName}}. Situação: {{ticket.status}}. Cliente: {{client.companyName}}",
    });
    expect(res.status).toBe(200);
    const { preview } = await res.json();
    expect(preview.subject).toMatch(/^Chamado .+ recebido$/);
    expect(preview.text).toBe(
      "Olá, <b>Maria</b>. Situação: Em atendimento. Cliente: Não disponível",
    );
    expect(preview.recipient).not.toBe(REQUESTER_EMAIL);
    expect(preview.recipient).toContain("•••@example.test");
    expect(await queueRows(ids.ticket)).toHaveLength(0);
    expect(vi.mocked(sendEmail)).not.toHaveBeenCalled();
  });

  it("fora do expediente: agenda na fila (NO_CC, solicitante), HTML escapado, trilha sem PII", async () => {
    const logs: string[] = [];
    for (const m of ["log", "warn", "error", "info"] as const) {
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
        logs.push(a.map(String).join(" "));
      });
    }
    const body = send();
    const res = await post(ids.ticket, body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      outcome: "QUEUED",
      scheduledFor: NEXT_OPENING.toISOString(),
    });
    expect(vi.mocked(sendEmail)).not.toHaveBeenCalled();

    const [row] = await queueRows(ids.ticket);
    expect(row.status).toBe("WAITING");
    expect(row.tenantId).toBe(TENANT);
    expect(row.space).toBe(SPACE);
    expect(row.recipientHint).toEqual({
      kind: "ticket_requester",
      ticketId: ids.ticket,
    });
    const payload = row.payload as { html: string; subject: string };
    expect(payload.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(payload.html).not.toContain("<script>");
    expect(payload.html).toContain("&lt;b&gt;Maria&lt;/b&gt;");

    const ev = await prisma.commercialFlowEvent.findFirstOrThrow({
      where: { ticketId: ids.ticket, type: "ticket.communication_sent" },
    });
    expect(ev.createdById).toBe(ADMIN.id);
    expect(ev.metadata).toMatchObject({
      templateId: "mensagem_livre",
      outcome: "QUEUED",
      queueId: row.id,
    });
    const trail = JSON.stringify(ev);
    expect(trail).not.toContain(REQUESTER_EMAIL);
    expect(trail).not.toContain("alert(1)");
    expect(logs.join("\n")).not.toContain(REQUESTER_EMAIL);

    // Mesmo pedido de novo (duplo clique): uma linha na fila, um evento na trilha.
    expect((await post(ids.ticket, body)).status).toBe(200);
    expect(await queueRows(ids.ticket)).toHaveLength(1);
    expect(
      await prisma.commercialFlowEvent.count({
        where: { ticketId: ids.ticket, type: "ticket.communication_sent" },
      }),
    ).toBe(1);
  });

  it("no expediente: envia ao solicitante, sem CC, e o histórico mostra o envio", async () => {
    vi.mocked(evaluateBusinessHours).mockResolvedValue({
      open: true,
      nextOpening: NEXT_OPENING,
      timezone: "America/Sao_Paulo",
    });
    const res = await post(ids.ticket, send({ templateId: "parecer" }));
    expect(await res.json()).toMatchObject({ outcome: "SENT" });
    expect(vi.mocked(sendEmail)).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(sendEmail).mock.calls[0][0];
    expect(arg.to).toBe(REQUESTER_EMAIL);
    expect(arg.cc ?? []).toEqual([]);
    expect((arg as unknown as Record<string, unknown>).bcc).toBeUndefined();

    const hist = await (await get(ids.ticket)).json();
    const raw = JSON.stringify(hist);
    expect(raw).not.toContain(REQUESTER_EMAIL);
    expect(raw).not.toContain("payload");
    expect(raw).not.toContain("alert(1)");
    const sent = hist.history.find(
      (h: { status: string }) => h.status === "SENT",
    );
    expect(sent).toMatchObject({
      channel: "E-mail",
      type: "Comunicação manual ao solicitante",
      templateLabel: "Parecer técnico",
      statusLabel: "Enviado",
      author: "Admin Comunicação",
    });
    expect(
      hist.history.some((h: { status: string }) => h.status === "WAITING"),
    ).toBe(true);
  });
});
