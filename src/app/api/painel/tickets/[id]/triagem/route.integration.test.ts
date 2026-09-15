/**
 * Autorização da rota de triagem, contra Postgres real.
 *
 * Concluir a triagem decide prioridade, estimativa, valor/hora congelado,
 * faturabilidade, exposição e a necessidade de aprovação do solicitante —
 * por isso é `requireAdmin`. Só a SESSÃO é simulada (`@/auth`); guard,
 * repositório e banco são os de verdade. O envio de e-mail é simulado para o
 * teste não depender de SMTP.
 *
 * Como rodar localmente:
 *   npm run test -- triagem/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@/lib/email", () => ({
  getEmailConfig: vi.fn(() => ({ from: { address: "noreply@example.com" } })),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { getSpace } from "@/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@/lib/spaces/server";
import { GET, POST } from "./route";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
const OUTRO_ESPACO = "marketing";
const ADMIN = { id: "triagem-route-admin", role: "admin" };
// Colaborador COM acesso ao espaço: pertencer ao espaço não é autorização.
const COLABORADOR = {
  id: "triagem-route-colab",
  role: "colaborador",
  spaces: [SPACE],
};

const ticketIds: string[] = [];
const taskIds: string[] = [];
let seq = 80_000;

const TRIAGEM = {
  priority: "HIGH",
  estimatedMinutes: 60,
  technicalAnalysis: "Análise técnica suficientemente longa para o schema.",
  billable: false,
  billingReason: "Cortesia",
};

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function postTriagem(ticketId: string, body: unknown = TRIAGEM) {
  return POST(
    new NextRequest(`http://localhost/api/painel/tickets/${ticketId}/triagem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    params(ticketId),
  );
}

function getPrevia(ticketId: string) {
  return GET(
    new NextRequest(`http://localhost/api/painel/tickets/${ticketId}/triagem`),
    params(ticketId),
  );
}

/** Chamado recém-aberto, sem pedido de vínculo — pronto para triar. */
async function novoChamado(space: string = SPACE) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Task de chamado ${randomUUID()}`,
      status: "TODO",
    },
    select: { id: true },
  });
  taskIds.push(task.id);
  seq += 1;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT_ID,
      space,
      number: seq,
      code: `TR-${seq}`,
      type: "suporte",
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      taskId: task.id,
    },
  });
  ticketIds.push(ticket.id);
  await prisma.task.update({
    where: { id: task.id },
    data: { ticketId: ticket.id },
  });
  return ticket;
}

async function esperarIntocado(ticketId: string) {
  const row = await prisma.ticket.findUniqueOrThrow({
    where: { id: ticketId },
  });
  expect(row.triageState).toBe("PENDING_TRIAGE");
  expect(row.billingKind).toBe("PENDING");
  expect(row.estimatedMinutes).toBeNull();
  expect(row.priority).toBe("MEDIUM");
}

beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(SPACE));
  vi.mocked(sendEmail).mockClear();
  sessao(ADMIN);
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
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
});

describe("POST /triagem — autorização", () => {
  it("sem sessão: 401 e nada gravado", async () => {
    sessao(null);
    const ticket = await novoChamado();
    expect((await postTriagem(ticket.id)).status).toBe(401);
    await esperarIntocado(ticket.id);
  });

  it("colaborador do espaço (sem permissão): 403, nada gravado e nenhum e-mail", async () => {
    sessao(COLABORADOR);
    const ticket = await novoChamado();

    const res = await postTriagem(ticket.id);

    expect(res.status).toBe(403);
    await esperarIntocado(ticket.id);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("administrador conclui a triagem", async () => {
    const ticket = await novoChamado();

    const res = await postTriagem(ticket.id);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket.triageState).toBe("READY");
    expect(body.ticket.billingKind).toBe("NON_BILLABLE_OTHER");
    const row = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(row.triagedById).toBe(ADMIN.id);
    expect(row.estimatedMinutes).toBe(60);
  });

  it("chamado de OUTRO espaço: 404 e intocado — mesmo para administrador", async () => {
    const ticket = await novoChamado(OUTRO_ESPACO);

    const res = await postTriagem(ticket.id);

    expect(res.status).toBe(404);
    await esperarIntocado(ticket.id);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("chamado inexistente: 404", async () => {
    expect((await postTriagem(`inexistente-${randomUUID()}`)).status).toBe(404);
  });
});

describe("GET /triagem — prévia financeira", () => {
  it("colaborador não vê valor/hora nem exposição: 403", async () => {
    sessao(COLABORADOR);
    const ticket = await novoChamado();
    const res = await getPrevia(ticket.id);
    expect(res.status).toBe(403);
    expect(await res.json()).not.toHaveProperty("preview");
  });

  it("sem sessão: 401", async () => {
    sessao(null);
    const ticket = await novoChamado();
    expect((await getPrevia(ticket.id)).status).toBe(401);
  });

  it("administrador recebe a prévia", async () => {
    const ticket = await novoChamado();
    const res = await getPrevia(ticket.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("preview.limitCents");
  });
});
