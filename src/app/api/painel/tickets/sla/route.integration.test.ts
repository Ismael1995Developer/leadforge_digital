/**
 * GET/PUT /api/painel/tickets/sla — metas de SLA da fila (D1) e capacidade
 * (D12), contra rotas reais, Postgres de teste (Tickets 2C, etapa 3).
 *
 * Cobre: guard (`requireTicketsOwner`, mesma matriz de tickets/aprovadores),
 * persistência em `TicketQueueSettings` — e, o ponto central desta rota,
 * que ela NUNCA grava em `PricingSettings` (D21).
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/sla/route.integration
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
import { GET, PUT } from "./route";

const sfx = randomUUID().slice(0, 8);
const T_OUTRO = `sla-b-${sfx}`;

const criados = { users: [] as string[] };

type Vinculo = [tenantId: string, role: "owner" | "member", active?: boolean];

async function usuario(
  opts: { role?: string; master?: boolean; tenants?: Vinculo[] } = {},
) {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@sla.test`,
      password: "x",
      name: "Fixture SLA",
      role: opts.role ?? "admin",
      isMasterAdmin: opts.master ?? false,
      spaces: ["myfamily"],
    },
  });
  criados.users.push(u.id);
  for (const [tenantId, role, active] of opts.tenants ?? []) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: u.id, role, active: active ?? true },
    });
  }
  return u;
}

function sessao(u: { id: string; role: string } | null, tenantClaim?: string) {
  vi.mocked(auth).mockResolvedValue(
    (u
      ? {
          user: {
            id: u.id,
            role: u.role,
            spaces: ["myfamily"],
            tenantId: tenantClaim,
          },
        }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const url = () => "http://localhost/api/painel/tickets/sla";
const req = (method: string, body?: unknown) =>
  new NextRequest(url(), {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const VALID_SETTINGS = {
  slaUrgentBusinessDays: 1,
  slaStandardBusinessDays: 3,
  queueParallelism: 2,
};

beforeEach(async () => {
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  await prisma.tenant.create({
    data: { id: T_OUTRO, slug: T_OUTRO, name: T_OUTRO },
  });
});

afterEach(async () => {
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({ where: { id: T_OUTRO } });
  await prisma.ticketQueueSettings.updateMany({
    where: { tenantId: "leadforge" },
    data: {
      slaUrgentBusinessDays: 1,
      slaStandardBusinessDays: 3,
      queueParallelism: 1,
    },
  });
  await prisma.ticketQueueSettings.deleteMany({ where: { tenantId: T_OUTRO } });
  vi.restoreAllMocks();
});

describe("guard — requireTicketsOwner, mesma matriz de tickets/aprovadores", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await GET()).status).toBe(401);
    expect((await PUT(req("PUT", VALID_SETTINGS))).status).toBe(401);
  });

  it("colaborador do leadforge: 403", async () => {
    sessao(
      await usuario({
        role: "colaborador",
        tenants: [["leadforge", "member"]],
      }),
      "leadforge",
    );
    expect((await GET()).status).toBe(403);
  });

  it("admin do leadforge que não é dono: 403", async () => {
    sessao(await usuario({ tenants: [["leadforge", "member"]] }), "leadforge");
    expect((await GET()).status).toBe(403);
    expect((await PUT(req("PUT", VALID_SETTINGS))).status).toBe(403);
  });

  it("Master com o cookie apontando para outro tenant: 403", async () => {
    sessao(await usuario({ master: true, tenants: [] }), "leadforge");
    cookieStore["lf_admin_tenant"] = T_OUTRO;
    expect((await GET()).status).toBe(403);
  });

  it("dono do leadforge: 200 em GET e PUT", async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    expect((await GET()).status).toBe(200);
    expect((await PUT(req("PUT", VALID_SETTINGS))).status).toBe(200);
  });
});

describe("valores default (D1/D12) e validação", () => {
  it("GET sem configuração prévia devolve os defaults decididos (D1: 1/3, D12: 1)", async () => {
    await prisma.ticketQueueSettings.deleteMany({
      where: { tenantId: "leadforge" },
    });
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");

    const res = await GET();
    const { settings } = await res.json();

    expect(settings).toEqual({
      slaUrgentBusinessDays: 1,
      slaStandardBusinessDays: 3,
      queueParallelism: 1,
    });
  });

  it("rejeita 0 dias úteis (prazo instantâneo não faz sentido)", async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    const res = await PUT(
      req("PUT", { ...VALID_SETTINGS, slaUrgentBusinessDays: 0 }),
    );
    expect(res.status).toBe(400);
  });

  it("rejeita capacidade não inteira ou negativa", async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    expect(
      (await PUT(req("PUT", { ...VALID_SETTINGS, queueParallelism: -1 })))
        .status,
    ).toBe(400);
    expect(
      (await PUT(req("PUT", { ...VALID_SETTINGS, queueParallelism: 1.5 })))
        .status,
    ).toBe(400);
  });
});

describe("isolamento — nunca em PricingSettings, nunca em outro tenant", () => {
  it("grava em TicketQueueSettings; PricingSettings do leadforge fica intocada", async () => {
    const pricingAntes = await prisma.pricingSettings.findFirst({
      where: { tenantId: "leadforge" },
    });

    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    const res = await PUT(req("PUT", VALID_SETTINGS));
    expect(res.status).toBe(200);

    const queueSettings = await prisma.ticketQueueSettings.findUnique({
      where: { tenantId: "leadforge" },
    });
    expect(queueSettings?.slaStandardBusinessDays).toBe(3);
    expect(queueSettings?.queueParallelism).toBe(2);

    const pricingDepois = await prisma.pricingSettings.findFirst({
      where: { tenantId: "leadforge" },
    });
    expect(pricingDepois).toEqual(pricingAntes);
  });

  it("não altera TicketQueueSettings de outro tenant", async () => {
    await prisma.ticketQueueSettings.create({
      data: {
        tenantId: T_OUTRO,
        slaUrgentBusinessDays: 5,
        slaStandardBusinessDays: 10,
        queueParallelism: 7,
      },
    });

    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    await PUT(req("PUT", VALID_SETTINGS));

    const outro = await prisma.ticketQueueSettings.findUnique({
      where: { tenantId: T_OUTRO },
    });
    expect(outro?.slaUrgentBusinessDays).toBe(5);
    expect(outro?.slaStandardBusinessDays).toBe(10);
    expect(outro?.queueParallelism).toBe(7);
  });
});
