/**
 * GET/POST /api/painel/configuracoes/empresa/horario-funcionamento/excecoes
 * e DELETE .../excecoes/:id — contra rotas reais, Postgres de teste (Tickets
 * 2C, etapa 3).
 *
 * Cobre: guard (`requireTicketsOwner`), validação (data inválida, OPEN sem
 * início < fim, motivo curto, data repetida → 409), exclusão FÍSICA (não
 * soft delete), isolamento de tenant, e a precedência exceção > feriado >
 * regra da semana confirmada pelo caminho REAL — não só na engine pura.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- excecoes/route.integration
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
import { GET, POST } from "./route";
import { DELETE } from "./[id]/route";
import { getTicketCalendar } from "@backend/lib/tickets/calendar-repository";
import { isBusinessMoment } from "@backend/lib/tickets/business-calendar";

const sfx = randomUUID().slice(0, 8);
const T_OUTRO = `excecoes-b-${sfx}`;

const criados = { users: [] as string[] };

type Vinculo = [tenantId: string, role: "owner" | "member", active?: boolean];

async function usuario(
  opts: { role?: string; master?: boolean; tenants?: Vinculo[] } = {},
) {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@excecoes.test`,
      password: "x",
      name: "Fixture Exceções",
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

const url = (caminho: string) =>
  `http://localhost/api/painel/configuracoes/empresa/horario-funcionamento${caminho}`;
const req = (method: string, body?: unknown) =>
  new NextRequest(url("/excecoes"), {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const criadosExcecoes: string[] = [];

beforeEach(async () => {
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  await prisma.tenant.create({
    data: { id: T_OUTRO, slug: T_OUTRO, name: T_OUTRO },
  });
});

afterEach(async () => {
  await prisma.companyCalendarException.deleteMany({
    where: { id: { in: criadosExcecoes.splice(0) } },
  });
  await prisma.companyCalendarException.deleteMany({
    where: { tenantId: { in: ["leadforge", T_OUTRO] } },
  });
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({ where: { id: T_OUTRO } });
  vi.restoreAllMocks();
});

describe("guard — requireTicketsOwner", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(req("POST", {}))).status).toBe(401);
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
  });

  it("Master com o cookie apontando para outro tenant: 403", async () => {
    sessao(await usuario({ master: true, tenants: [] }), "leadforge");
    cookieStore["lf_admin_tenant"] = T_OUTRO;
    expect((await GET()).status).toBe(403);
  });

  it("dono do leadforge: 200", async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    expect((await GET()).status).toBe(200);
  });
});

describe("validação", () => {
  beforeEach(async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
  });

  it("data inválida: 400", async () => {
    const res = await POST(
      req("POST", {
        date: "2026-02-30",
        kind: "CLOSED",
        reason: "motivo válido",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("OPEN sem início/fim: 400", async () => {
    const res = await POST(
      req("POST", {
        date: "2026-05-05",
        kind: "OPEN",
        reason: "motivo válido",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("OPEN com início >= fim: 400", async () => {
    const res = await POST(
      req("POST", {
        date: "2026-05-05",
        kind: "OPEN",
        start: "14:00",
        end: "10:00",
        reason: "motivo válido",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("motivo curto: 400", async () => {
    const res = await POST(
      req("POST", { date: "2026-05-05", kind: "CLOSED", reason: "pq" }),
    );
    expect(res.status).toBe(400);
  });

  it("data repetida (mesmo tenant): 409, sem duplicar a linha", async () => {
    const primeira = await POST(
      req("POST", {
        date: "2026-05-06",
        kind: "CLOSED",
        reason: "recesso de teste",
      }),
    );
    expect(primeira.status).toBe(201);
    const { exception } = await primeira.json();
    criadosExcecoes.push(exception.id);

    const segunda = await POST(
      req("POST", {
        date: "2026-05-06",
        kind: "OPEN",
        start: "09:00",
        end: "12:00",
        reason: "outra tentativa",
      }),
    );
    expect(segunda.status).toBe(409);

    const total = await prisma.companyCalendarException.count({
      where: { tenantId: "leadforge", date: "2026-05-06" },
    });
    expect(total).toBe(1);
  });
});

describe("CRUD e exclusão física", () => {
  it("cria, lista e exclui — a linha some de verdade do banco (sem soft delete)", async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");

    const post = await POST(
      req("POST", {
        date: "2026-06-15",
        kind: "CLOSED",
        reason: "ponte de teste",
      }),
    );
    expect(post.status).toBe(201);
    const { exception } = await post.json();
    expect(exception.reason).toBe("ponte de teste");
    expect(exception.createdById).toBeTruthy();

    const listaAntes = await GET();
    const { exceptions: antes } = await listaAntes.json();
    expect(antes.some((e: { id: string }) => e.id === exception.id)).toBe(true);

    const del = await DELETE(
      new Request(url(`/excecoes/${exception.id}`)),
      ctx(exception.id),
    );
    expect(del.status).toBe(200);

    const row = await prisma.companyCalendarException.findUnique({
      where: { id: exception.id },
    });
    expect(row).toBeNull(); // remoção física — não "deletedAt" preenchido
  });

  it("excluir um id de outro tenant não afeta nada (WHERE id + tenantId)", async () => {
    const deOutro = await prisma.companyCalendarException.create({
      data: {
        tenantId: T_OUTRO,
        date: "2026-06-16",
        kind: "CLOSED",
        reason: "recesso do outro tenant",
        createdById: "seed",
      },
    });

    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    await DELETE(new Request(url(`/excecoes/${deOutro.id}`)), ctx(deOutro.id));

    const aindaExiste = await prisma.companyCalendarException.findUnique({
      where: { id: deOutro.id },
    });
    expect(aindaExiste).not.toBeNull();
  });
});

describe("precedência exceção > feriado > regra da semana — confirmada pelo caminho real (repositório → adaptador → motor puro)", () => {
  beforeEach(async () => {
    // Não confia no que outra suíte deixou no CompanyInfo compartilhado —
    // fixa a janela conhecida antes de cada teste de precedência.
    await prisma.companyInfo.upsert({
      where: { tenantId: "leadforge" },
      create: {
        tenantId: "leadforge",
        businessDays: [1, 2, 3, 4, 5],
        businessStart: "08:00",
        businessEnd: "18:00",
        timezone: "America/Sao_Paulo",
      },
      update: {
        businessDays: [1, 2, 3, 4, 5],
        businessStart: "08:00",
        businessEnd: "18:00",
        timezone: "America/Sao_Paulo",
      },
    });
  });

  it("CLOSED fecha um dia que seria útil", async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    const post = await POST(
      req("POST", {
        date: "2026-07-07", // terça comum
        kind: "CLOSED",
        reason: "recesso interno",
      }),
    );
    const { exception } = await post.json();
    criadosExcecoes.push(exception.id);

    const { window, exceptions } = await getTicketCalendar();
    // 10h America/Sao_Paulo (UTC-3, sem DST desde 2019) = 13h UTC.
    expect(
      isBusinessMoment(
        new Date("2026-07-07T13:00:00.000Z"),
        window,
        exceptions,
      ),
    ).toBe(false);
  });

  it("OPEN reabre um feriado nacional — exceção vale mais que o feriado", async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    // 2026-11-20 é feriado nacional fixo (Consciência Negra, D6) E sexta-feira.
    const post = await POST(
      req("POST", {
        date: "2026-11-20",
        kind: "OPEN",
        start: "09:00",
        end: "12:00",
        reason: "plantão no feriado",
      }),
    );
    const { exception } = await post.json();
    criadosExcecoes.push(exception.id);

    const { window, exceptions } = await getTicketCalendar();

    // 10h no fuso da empresa, dentro do plantão.
    const dentroDoPlantao = new Date(
      Date.UTC(2026, 10, 20, 12, 0), // 09h America/Sao_Paulo (UTC-3) ≈ 12h UTC
    );
    expect(isBusinessMoment(dentroDoPlantao, window, exceptions)).toBe(true);
  });
});
