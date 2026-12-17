/**
 * Chamados do cliente SaaS (Feature-019.8): o cliente registra o pedido da
 * PRÓPRIA organização (A × B), idempotente e com limite; a rotina da agência
 * o transforma em Ticket na fila da LeadForge, sem duplicar.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-support/support.integration.test.ts --maxWorkers=1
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
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// Nenhum e-mail nem sino de verdade: o aviso da equipe é um efeito secundário.
vi.mock("@backend/lib/tickets/on-opened", () => ({
  runTicketOpenedSideEffects: vi.fn().mockResolvedValue(undefined),
}));
// O disparo na hora é só um pedido HTTP à rotina; aqui basta ver se foi pedido.
vi.mock("@backend/lib/agendador/trigger", () => ({
  queueSupportTicketsNow: vi.fn(),
}));
vi.mock("@backend/lib/saas-catalog/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/saas-catalog/repository")
  >()),
  loadEffectiveRights: vi.fn(),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { resolveEffectiveRights } from "@backend/lib/saas-catalog/resolve";
import type { CatalogModule } from "@backend/lib/saas-catalog/types";
import { runTicketOpenedSideEffects } from "@backend/lib/tickets/on-opened";
import { queueSupportTicketsNow } from "@backend/lib/agendador/trigger";
import {
  GET as LIST,
  POST as CREATE,
} from "../../../../Front_End/src/app/api/flow/chamados/route";
import { GET as DETAIL } from "../../../../Front_End/src/app/api/flow/chamados/[id]/route";
import { listSupportRequestsAdmin } from "./admin";
import { materializeSupportRequests } from "./materialize";

const RUN = `sp${Date.now()}`;
const userIds: string[] = [];
const tenantIds: string[] = [];
const orgIds: string[] = [];
const requestIds: string[] = [];

const crm: CatalogModule = {
  key: "flow.crm",
  features: ["deal"],
  write: true,
  limits: { openDeals: 10 },
};

beforeAll(async () => {
  // Banco dedicado de teste: parte sem pedidos pendentes de outras execuções.
  await prisma.saasSupportRequest.deleteMany({});
});

beforeEach(() => {
  vi.mocked(runTicketOpenedSideEffects).mockClear();
  vi.mocked(loadEffectiveRights).mockImplementation(
    async (_db, scope, productKey, opts) =>
      resolveEffectiveRights({
        organizationId: scope.organizationId,
        productKey,
        offer: {
          id: "oferta-id-interno",
          productKey,
          limitsApproved: true,
          packages: { free: [crm], plus: [crm], premium: [crm] },
          promotion: null,
        },
        promotion: null,
        paidPackage: null,
        addons: [],
        usage: opts.usage ?? {},
        now: opts.now,
      }),
  );
});

afterEach(() => vi.mocked(auth).mockReset());

afterAll(async () => {
  const requests = await prisma.saasSupportRequest.findMany({
    where: { organizationId: { in: orgIds } },
    select: { ticketId: true },
  });
  const ticketIds = requests.flatMap((r) => (r.ticketId ? [r.ticketId] : []));
  await prisma.saasSupportRequest.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  if (ticketIds.length > 0) {
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: ticketIds } },
    });
    await prisma.task.deleteMany({ where: { ticketId: { in: ticketIds } } });
    await prisma.ticket.deleteMany({ where: { id: { in: ticketIds } } });
  }
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

async function organizacao(rotulo: string) {
  const id = `${RUN}-${rotulo}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  tenantIds.push(id);
  const org = await prisma.saasOrganization.create({
    data: { name: `Oficina ${rotulo}`, tenantId: id },
  });
  orgIds.push(org.id);
  return { tenantId: id, organizationId: org.id };
}

async function pessoa(tenantId: string | null, master = false) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}.test`,
      password: "x",
      name: `Cliente ${RUN}`,
      role: master ? "admin" : "colaborador",
      kind: "HUMAN",
      spaces: ["marketing"],
      isMasterAdmin: master,
      twoFactorEnabled: master,
    },
  });
  userIds.push(user.id);
  if (tenantId) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: user.id, role: "owner", active: true },
    });
  }
  return { id: user.id, email: user.email };
}

function como(userId: string) {
  vi.mocked(auth).mockResolvedValue({
    user: { id: userId, role: "colaborador" },
  } as never);
}

const corpo = (over: object = {}) => ({
  category: "BILLING",
  subject: "Cobrança duplicada",
  description: "Vi duas cobranças do mesmo plano neste mês.",
  idempotencyKey: `key-${randomUUID()}`,
  ...over,
});

async function abrir(userId: string, body: object) {
  como(userId);
  const res = await CREATE(
    new NextRequest("http://localhost/api/flow/chamados", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );
  const json = await res.json().catch(() => ({}));
  if (json.request?.id) requestIds.push(json.request.id);
  return { status: res.status, json };
}

async function listar(userId: string) {
  como(userId);
  const res = await LIST();
  return {
    status: res.status,
    items: ((await res.json()).items ?? []) as { id: string }[],
  };
}

async function ler(userId: string, id: string) {
  como(userId);
  const res = await DETAIL(
    new NextRequest(`http://localhost/api/flow/chamados/${id}`),
    { params: Promise.resolve({ id }) },
  );
  return { status: res.status, json: await res.json() };
}

describe("chamados do cliente (019.8) — A × B", () => {
  it("abre, lista e lê só os pedidos da PRÓPRIA organização", async () => {
    const a = await organizacao("a");
    const b = await organizacao("b");
    const ana = await pessoa(a.tenantId);
    const beto = await pessoa(a.tenantId); // outro membro da mesma organização
    const carla = await pessoa(b.tenantId);

    const aberto = await abrir(ana.id, corpo());
    expect(aberto.status).toBe(201);
    expect(aberto.json.request).toMatchObject({
      category: "BILLING",
      status: "RECEIVED",
      protocol: null,
    });
    const id = aberto.json.request.id as string;

    expect((await listar(ana.id)).items.map((i) => i.id)).toEqual([id]);
    expect((await listar(beto.id)).items.map((i) => i.id)).toEqual([id]); // mesma organização
    expect((await listar(carla.id)).items).toEqual([]); // outra organização

    expect((await ler(beto.id, id)).status).toBe(200);
    expect((await ler(carla.id, id)).status).toBe(404); // IDOR: sem pista
  });

  it("a resposta não vaza ticket, autor, organização nem nota interna", async () => {
    const a = await organizacao("dto");
    const ana = await pessoa(a.tenantId);
    const { json } = await abrir(ana.id, corpo());
    expect(Object.keys(json.request).sort()).toEqual([
      "category",
      "createdAt",
      "id",
      "protocol",
      "status",
      "subject",
    ]);
    const detalhe = await ler(ana.id, json.request.id);
    expect(Object.keys(detalhe.json.request).sort()).toEqual([
      "category",
      "createdAt",
      "description",
      "id",
      "protocol",
      "status",
      "subject",
    ]);
    expect(JSON.stringify(detalhe.json)).not.toMatch(
      /ticketId|requesterUserId|organizationId|internalNotes|tenantId/,
    );
  });

  it("repetir o envio com a mesma chave devolve o mesmo pedido; duplo clique simultâneo também", async () => {
    const a = await organizacao("idem");
    const ana = await pessoa(a.tenantId);
    const body = corpo();
    vi.mocked(queueSupportTicketsNow).mockClear();
    const primeiro = await abrir(ana.id, body);
    const repetido = await abrir(ana.id, body);
    expect(primeiro.status).toBe(201);
    expect(repetido.status).toBe(200);
    expect(repetido.json.request.id).toBe(primeiro.json.request.id);
    // O ticket é pedido na hora só para o pedido novo, não para o reenvio.
    expect(queueSupportTicketsNow).toHaveBeenCalledTimes(1);

    const outro = corpo();
    const [x, y] = await Promise.all([
      abrir(ana.id, outro),
      abrir(ana.id, outro),
    ]);
    expect(x.json.request.id).toBe(y.json.request.id);
    expect(
      await prisma.saasSupportRequest.count({
        where: { idempotencyKey: outro.idempotencyKey },
      }),
    ).toBe(1);
  });

  it("a chave de outra organização é recusada e nada vaza", async () => {
    const a = await organizacao("chave-a");
    const b = await organizacao("chave-b");
    const ana = await pessoa(a.tenantId);
    const carla = await pessoa(b.tenantId);
    const body = corpo();
    expect((await abrir(ana.id, body)).status).toBe(201);
    const roubo = await abrir(carla.id, body);
    expect(roubo.status).toBe(409);
    expect(JSON.stringify(roubo.json)).not.toContain("Cobrança duplicada");
    expect((await listar(carla.id)).items).toEqual([]);
  });

  it("corpo estrito: organização/autor no corpo, categoria desconhecida e texto curto são 400", async () => {
    const a = await organizacao("estrito");
    const ana = await pessoa(a.tenantId);
    const antes = await prisma.saasSupportRequest.count({
      where: { organizationId: a.organizationId },
    });
    for (const extra of [
      { organizationId: "outra" },
      { requesterUserId: "outro" },
      { ticketId: "x" },
      { category: "HACK" },
      { subject: "ab" },
      { description: "curto" },
      { idempotencyKey: "curta" },
      { subject: "linha1\nlinha2" },
    ]) {
      const res = await abrir(ana.id, corpo(extra));
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect(
      await prisma.saasSupportRequest.count({
        where: { organizationId: a.organizationId },
      }),
    ).toBe(antes);
  });

  it("limita a cinco pedidos por hora por pessoa (429) sem gravar o excedente", async () => {
    const a = await organizacao("limite");
    const ana = await pessoa(a.tenantId);
    for (let i = 0; i < 5; i += 1) {
      expect((await abrir(ana.id, corpo())).status).toBe(201);
    }
    const excedente = await abrir(ana.id, corpo());
    expect(excedente.status).toBe(429);
    expect(
      await prisma.saasSupportRequest.count({
        where: { organizationId: a.organizationId },
      }),
    ).toBe(5);
  });

  it("a agência (Master) recebe 403 e quem não está logado recebe 401", async () => {
    const master = await pessoa(null, true);
    como(master.id);
    expect((await LIST()).status).toBe(403);
    expect((await abrir(master.id, corpo())).status).toBe(403);
    expect((await ler(master.id, "c".repeat(25))).status).toBe(403);
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await LIST()).status).toBe(401);
  });

  it("id malformado ou inexistente é 404", async () => {
    const a = await organizacao("404");
    const ana = await pessoa(a.tenantId);
    expect((await ler(ana.id, "x")).status).toBe(404);
    expect((await ler(ana.id, "c".repeat(25))).status).toBe(404);
  });
});

describe("rotina da agência (019.8) — pedido vira ticket na fila da LeadForge", () => {
  it("cria o ticket em leadforge/marketing, com a organização no assunto, e o cliente passa a ver o andamento", async () => {
    const a = await organizacao("fila");
    const ana = await pessoa(a.tenantId);
    const { json } = await abrir(
      ana.id,
      corpo({
        category: "PLAN",
        subject: "Valor do Plus",
        description: "Quanto custa o plano Plus por ano?",
      }),
    );
    const id = json.request.id as string;

    const result = await materializeSupportRequests();
    expect(result.created).toBeGreaterThanOrEqual(1);

    const row = await prisma.saasSupportRequest.findUniqueOrThrow({
      where: { id },
      include: { ticket: true },
    });
    expect(row.ticketId).not.toBeNull();
    expect(row.materializedAt).not.toBeNull();
    expect(row.ticket).toMatchObject({
      tenantId: "leadforge",
      space: "marketing",
      source: "flow",
      type: "duvida",
      requesterEmail: ana.email,
      clientId: null,
      status: "OPEN",
    });
    expect(row.ticket?.subject).toBe(
      "[Flow · Planos e valores] Oficina fila — Valor do Plus",
    );
    expect(row.ticket?.description).toContain("Organização: Oficina fila");
    expect(row.ticket?.description).toContain("Plano: Basic");
    expect(runTicketOpenedSideEffects).toHaveBeenCalledWith(row.ticketId);

    // o cliente vê o andamento e o protocolo, nada além
    const detalhe = await ler(ana.id, id);
    expect(detalhe.json.request).toMatchObject({ status: "OPEN" });
    expect(detalhe.json.request.protocol).toBe(row.ticket?.protocol);
    expect(detalhe.json.request.protocol).toBeTruthy();
  });

  it("rodar de novo, ou duas rotinas ao mesmo tempo, não duplica o ticket", async () => {
    const a = await organizacao("dup");
    const ana = await pessoa(a.tenantId);
    const { json } = await abrir(
      ana.id,
      corpo({ category: "COUPON", subject: "Cupom de desconto" }),
    );
    await Promise.all([
      materializeSupportRequests(),
      materializeSupportRequests(),
    ]);
    await materializeSupportRequests();
    const tickets = await prisma.ticket.count({
      where: { saasSupportRequests: { some: { id: json.request.id } } },
    });
    expect(tickets).toBe(1);
    const row = await prisma.saasSupportRequest.findUniqueOrThrow({
      where: { id: json.request.id },
      select: { ticketId: true },
    });
    // O aviso da equipe sai uma vez só para esse ticket.
    expect(
      vi
        .mocked(runTicketOpenedSideEffects)
        .mock.calls.filter(([ticketId]) => ticketId === row.ticketId),
    ).toHaveLength(1);
  });

  it("pedido de quem foi removido para de tentar e não trava os demais", async () => {
    const a = await organizacao("sem-autor");
    const ana = await pessoa(a.tenantId);
    const orfa = await abrir(ana.id, corpo({ subject: "Pedido sem autor" }));
    const normal = await abrir(
      (await pessoa(a.tenantId)).id,
      corpo({ subject: "Pedido normal" }),
    );
    await prisma.saasSupportRequest.update({
      where: { id: orfa.json.request.id },
      data: { requesterUserId: null },
    });

    const result = await materializeSupportRequests();
    expect(result.failed).toBeGreaterThanOrEqual(1);

    const orfaRow = await prisma.saasSupportRequest.findUniqueOrThrow({
      where: { id: orfa.json.request.id },
    });
    expect(orfaRow).toMatchObject({
      ticketId: null,
      lastError: "no_requester",
    });
    expect(orfaRow.attempts).toBeGreaterThanOrEqual(5);
    const normalRow = await prisma.saasSupportRequest.findUniqueOrThrow({
      where: { id: normal.json.request.id },
    });
    expect(normalRow.ticketId).not.toBeNull();

    // a equipe enxerga o pedido parado
    const admin = await listSupportRequestsAdmin(prisma);
    expect(admin.find((r) => r.id === orfa.json.request.id)).toMatchObject({
      stuck: true,
      organizationName: "Oficina sem-autor",
    });
    expect(admin.find((r) => r.id === normal.json.request.id)).toMatchObject({
      stuck: false,
    });
  });

  it("não mexe em cobrança nem cria Client da agência", async () => {
    const clients = await prisma.client.count();
    const invoices = await prisma.invoice.count();
    const a = await organizacao("sem-efeito");
    const ana = await pessoa(a.tenantId);
    await abrir(ana.id, corpo());
    await materializeSupportRequests();
    expect(await prisma.client.count()).toBe(clients);
    expect(await prisma.invoice.count()).toBe(invoices);
  });
});
