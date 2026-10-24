/**
 * Vínculo chamado ↔ Client, contra Postgres real: a rota do card
 * (`/cliente`) e o campo `clientId` da triagem.
 *
 * Só a SESSÃO é simulada (`@/auth`): guard, validação, repositório e banco
 * são os de verdade. É o que prova que o navegador não escolhe Client de
 * outro espaço, nem inativo, nem troca o Client de horas já fechadas.
 *
 * Espaço multi-cliente (LeadForge Digital), porque é onde o vínculo manual é
 * a única saída — o dedicado ainda tem a regra automática da abertura.
 *
 * Como rodar localmente:
 *   npm run test -- cliente/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
// A triagem manda e-mail pelo índice e o aviso de fila pelo `sender` direto:
// os dois mockados, nunca só o índice (ver docs/politica-de-validacao.md).
vi.mock("@backend/lib/email", () => ({
  getEmailConfig: vi.fn(() => ({ from: { address: "noreply@example.com" } })),
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { CLIENT_LINK_LOCKED_MESSAGE } from "@backend/lib/tickets/client-link";
import { POST as triagemPOST } from "../triagem/route";
import { GET, PUT } from "./route";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const OUTRO_ESPACO: SpaceId = "solar";
const SEM_CLIENTES: SpaceId = "particular";
const ADMIN = { id: "cliente-route-admin", role: "admin" };
const COLABORADOR = {
  id: "cliente-route-colab",
  role: "colaborador",
  spaces: [SPACE],
};

const ticketIds: string[] = [];
const taskIds: string[] = [];
const clientIds: string[] = [];
const runIds: string[] = [];

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

function espacoAtivo(space: SpaceId) {
  vi.mocked(getActiveSpaceId).mockResolvedValue(space);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(space));
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const url = (id: string) => `http://localhost/api/painel/tickets/${id}/cliente`;

function getVinculo(ticketId: string) {
  return GET(new NextRequest(url(ticketId)), params(ticketId));
}

function putVinculo(ticketId: string, body: unknown) {
  return PUT(
    new NextRequest(url(ticketId), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    params(ticketId),
  );
}

function postTriagem(ticketId: string, body: unknown) {
  return triagemPOST(
    new NextRequest(`http://localhost/api/painel/tickets/${ticketId}/triagem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    params(ticketId),
  );
}

const TRIAGEM = {
  priority: "HIGH",
  estimatedMinutes: 60,
  technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
  billable: false,
  billingReason: "Cortesia",
};

async function novoCliente(
  opts: {
    space?: string;
    status?: "ACTIVE" | "PAUSED";
    deleted?: boolean;
  } = {},
): Promise<string> {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: opts.space ?? SPACE,
      companyName: `Cliente vínculo ${randomUUID()}`,
      status: opts.status ?? "ACTIVE",
      deletedAt: opts.deleted ? new Date() : null,
    },
    select: { id: true },
  });
  clientIds.push(client.id);
  return client.id;
}

/** Chamado aberto por alguém sem e-mail cadastrado: nasce sem Client. */
async function novoChamado(
  opts: { space?: string; clientId?: string | null } = {},
) {
  const space = opts.space ?? SPACE;
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Task de chamado ${randomUUID()}`,
      status: "TODO",
      clientId: opts.clientId ?? null,
    },
    select: { id: true },
  });
  taskIds.push(task.id);
  const number =
    Math.floor(Date.now() % 900_000_000) +
    Math.floor(Math.random() * 100_000) +
    100_000_000;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT_ID,
      space,
      number,
      code: `CL-${number}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
      clientId: opts.clientId ?? null,
    },
  });
  ticketIds.push(ticket.id);
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: ticket.id },
  });
  return { ticket, taskId: task.id };
}

/** Horas do chamado apuradas num fechamento do Client (linha ativa). */
async function horasNoFechamento(ticketId: string, clientId: string) {
  const run = await prisma.billingRun.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      periodStartDate: "2026-09-01",
      periodEndDate: "2026-09-30",
      timezone: "America/Sao_Paulo",
      periodStart: new Date("2026-09-01T03:00:00.000Z"),
      periodEnd: new Date("2026-10-01T03:00:00.000Z"),
    },
    select: { id: true },
  });
  runIds.push(run.id);
  const line = await prisma.billingLine.create({
    data: {
      billingRunId: run.id,
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      sourceType: "TICKET_TIME",
      sourceId: `entrada-${randomUUID()}`,
      ticketId,
      description: "Horas do chamado",
      workedSeconds: 3600,
      hourlyRateCents: 15000,
      rateSource: "TICKET_TRIAGE",
      amountCents: 15000,
      billable: true,
      sourceOccurredAt: new Date("2026-09-15T15:00:00.000Z"),
    },
    select: { id: true },
  });
  return line.id;
}

async function eventosDeVinculo(ticketId: string) {
  return prisma.commercialFlowEvent.findMany({
    where: { ticketId, type: "ticket.client_linked" },
    select: { metadata: true },
  });
}

beforeEach(() => {
  espacoAtivo(SPACE);
  sessao(ADMIN);
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  const r = runIds.splice(0);
  const c = clientIds.splice(0);
  if (r.length) {
    await prisma.billingLine.deleteMany({ where: { billingRunId: { in: r } } });
    await prisma.billingRun.deleteMany({ where: { id: { in: r } } });
  }
  if (t.length) {
    await prisma.ticketApprovalToken.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  }
  if (k.length) await prisma.task.deleteMany({ where: { id: { in: k } } });
  if (c.length) await prisma.client.deleteMany({ where: { id: { in: c } } });
});

describe("/cliente — autorização", () => {
  it("colaborador do espaço: 403 no GET e no PUT, nada gravado", async () => {
    const clientId = await novoCliente();
    const { ticket } = await novoChamado();
    sessao(COLABORADOR);

    expect((await getVinculo(ticket.id)).status).toBe(403);
    expect((await putVinculo(ticket.id, { clientId })).status).toBe(403);

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.clientId).toBeNull();
  });

  it("chamado de outro espaço: 404, mesmo para admin", async () => {
    const { ticket } = await novoChamado({ space: OUTRO_ESPACO });
    expect((await getVinculo(ticket.id)).status).toBe(404);
  });
});

describe("GET /cliente — o que o seletor mostra", () => {
  it("só Clients ATIVOS do espaço; outro espaço, pausado e removido ficam fora", async () => {
    const ativo = await novoCliente();
    const outroEspaco = await novoCliente({ space: OUTRO_ESPACO });
    const pausado = await novoCliente({ status: "PAUSED" });
    const removido = await novoCliente({ deleted: true });
    const { ticket } = await novoChamado();

    const res = await getVinculo(ticket.id);
    expect(res.status).toBe(200);
    const { clientLink } = await res.json();
    const ids = clientLink.options.map((o: { id: string }) => o.id);

    expect(clientLink.enabled).toBe(true);
    expect(ids).toContain(ativo);
    expect(ids).not.toContain(outroEspaco);
    expect(ids).not.toContain(pausado);
    expect(ids).not.toContain(removido);
  });

  it("dois ou mais ativos: sem pré-seleção", async () => {
    await novoCliente();
    await novoCliente();
    const { ticket } = await novoChamado();

    const { clientLink } = await (await getVinculo(ticket.id)).json();
    expect(clientLink.suggestedClientId).toBeNull();
  });

  it("chamado já vinculado: pré-seleciona o vínculo, mesmo que o Client tenha sido pausado", async () => {
    await novoCliente();
    const pausado = await novoCliente({ status: "PAUSED" });
    const { ticket } = await novoChamado({ clientId: pausado });

    const { clientLink } = await (await getVinculo(ticket.id)).json();
    expect(clientLink.currentClientId).toBe(pausado);
    expect(clientLink.suggestedClientId).toBe(pausado);
    expect(clientLink.options[0]).toMatchObject({ id: pausado, active: false });
  });

  it("espaço sem carteira de clientes: seletor desligado", async () => {
    espacoAtivo(SEM_CLIENTES);
    const { ticket } = await novoChamado({ space: SEM_CLIENTES });

    const { clientLink } = await (await getVinculo(ticket.id)).json();
    expect(clientLink.enabled).toBe(false);
    expect(clientLink.options).toEqual([]);
  });
});

describe("PUT /cliente — gravação", () => {
  it("vincula chamado e Task, registra a trilha uma vez e repetir não grava de novo", async () => {
    const clientId = await novoCliente();
    const { ticket, taskId } = await novoChamado();

    const res = await putVinculo(ticket.id, { clientId });
    expect(res.status).toBe(200);
    expect((await res.json()).changed).toBe(true);

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(row.clientId).toBe(clientId);
    expect(task.clientId).toBe(clientId);

    // Duplo clique: mesma escolha, nenhuma gravação nem evento novo.
    const again = await putVinculo(ticket.id, { clientId });
    expect((await again.json()).changed).toBe(false);
    const eventos = await eventosDeVinculo(ticket.id);
    expect(eventos).toHaveLength(1);
    expect(eventos[0].metadata).toMatchObject({
      origin: "manual",
      fromClientId: null,
      toClientId: clientId,
    });
  });

  it("Client de outro espaço: 400 e nada gravado", async () => {
    const outro = await novoCliente({ space: OUTRO_ESPACO });
    const { ticket } = await novoChamado();

    expect((await putVinculo(ticket.id, { clientId: outro })).status).toBe(400);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.clientId).toBeNull();
  });

  it("Client pausado ou removido: 400", async () => {
    const pausado = await novoCliente({ status: "PAUSED" });
    const removido = await novoCliente({ deleted: true });
    const { ticket } = await novoChamado();

    expect((await putVinculo(ticket.id, { clientId: pausado })).status).toBe(
      400,
    );
    expect((await putVinculo(ticket.id, { clientId: removido })).status).toBe(
      400,
    );
  });

  it("corpo com campo a mais é recusado", async () => {
    const clientId = await novoCliente();
    const { ticket } = await novoChamado();
    const res = await putVinculo(ticket.id, { clientId, billable: true });
    expect(res.status).toBe(400);
  });

  it("Task apontada à mão para outro Client continua como está", async () => {
    const antigo = await novoCliente();
    const novo = await novoCliente();
    const manual = await novoCliente();
    const { ticket, taskId } = await novoChamado({ clientId: antigo });
    await prisma.task.update({
      where: { id: taskId },
      data: { clientId: manual },
    });

    expect((await putVinculo(ticket.id, { clientId: novo })).status).toBe(200);
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(task.clientId).toBe(manual);
  });

  it("horas já num fechamento ativo: troca recusada; com o fechamento cancelado, liberada", async () => {
    const antigo = await novoCliente();
    const novo = await novoCliente();
    const { ticket } = await novoChamado({ clientId: antigo });
    const lineId = await horasNoFechamento(ticket.id, antigo);

    const { clientLink } = await (await getVinculo(ticket.id)).json();
    expect(clientLink.lockedReason).toBe(CLIENT_LINK_LOCKED_MESSAGE);

    const recusada = await putVinculo(ticket.id, { clientId: novo });
    expect(recusada.status).toBe(409);
    expect((await recusada.json()).error).toBe(CLIENT_LINK_LOCKED_MESSAGE);
    // Tirar o Client também moveria as horas: mesma trava.
    expect((await putVinculo(ticket.id, { clientId: null })).status).toBe(409);
    expect(
      (await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .clientId,
    ).toBe(antigo);

    // Cancelar o fechamento libera a linha — e o vínculo.
    await prisma.billingLine.update({
      where: { id: lineId },
      data: { releasedAt: new Date() },
    });
    expect((await putVinculo(ticket.id, { clientId: novo })).status).toBe(200);
  });

  it("espaço sem carteira de clientes: 400", async () => {
    espacoAtivo(SEM_CLIENTES);
    const { ticket } = await novoChamado({ space: SEM_CLIENTES });
    const clientId = await novoCliente({ space: SEM_CLIENTES });
    expect((await putVinculo(ticket.id, { clientId })).status).toBe(400);
  });
});

describe("POST /triagem com clientId", () => {
  it("grava o Client na mesma triagem, com a Task e a trilha", async () => {
    const clientId = await novoCliente();
    const { ticket, taskId } = await novoChamado();

    const res = await postTriagem(ticket.id, { ...TRIAGEM, clientId });
    expect(res.status).toBe(200);

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(row.triageState).toBe("READY");
    expect(row.clientId).toBe(clientId);
    expect(task.clientId).toBe(clientId);
    const eventos = await eventosDeVinculo(ticket.id);
    expect(eventos).toHaveLength(1);
    expect(eventos[0].metadata).toMatchObject({
      origin: "triage",
      toClientId: clientId,
    });
  });

  it("Client inválido derruba a triagem inteira: nada concluído", async () => {
    const outro = await novoCliente({ space: OUTRO_ESPACO });
    const { ticket } = await novoChamado();

    const res = await postTriagem(ticket.id, { ...TRIAGEM, clientId: outro });
    expect(res.status).toBe(400);

    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triageState).toBe("PENDING_TRIAGE");
    expect(row.clientId).toBeNull();
  });

  it("sem o campo, a triagem não mexe no vínculo que o chamado já tinha", async () => {
    const clientId = await novoCliente();
    const { ticket } = await novoChamado({ clientId });

    expect((await postTriagem(ticket.id, TRIAGEM)).status).toBe(200);
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.clientId).toBe(clientId);
    expect(await eventosDeVinculo(ticket.id)).toHaveLength(0);
  });
});
