/**
 * Rotas do monitoramento — Postgres real.
 *
 * O foco é autorização e isolamento: quem NÃO pode ler não lê, nem por URL
 * direta, e nenhum tenant enxerga o outro. Esconder menu não conta como
 * controle de acesso, então aqui se bate na API.
 *
 * Como rodar localmente:
 *   npm run test -- monitoramento/route.integration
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
import { GET as resumo } from "./resumo/route";
import { GET as atividades } from "./atividades/route";
import { GET as acessos } from "./acessos/route";
import { GET as sessoesGet, POST as revogar } from "./sessoes/route";
import { POST as presenca } from "./presenca/route";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { recordAccess } from "@backend/lib/monitoramento/access";

const sufixo = randomUUID().slice(0, 8);
const TENANT_A = `mr-a-${sufixo}`;
const TENANT_B = `mr-b-${sufixo}`;
const criados = { users: [] as string[], tenants: [] as string[] };

async function tenant(id: string) {
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  criados.tenants.push(id);
}

async function usuario(opts: {
  role?: string;
  master?: boolean;
  membership?: { tenantId: string; role: string };
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Teste",
      role: opts.role ?? "admin",
      isMasterAdmin: opts.master ?? false,
    },
  });
  criados.users.push(user.id);
  if (opts.membership) {
    await prisma.tenantMembership.create({
      data: {
        tenantId: opts.membership.tenantId,
        userId: user.id,
        role: opts.membership.role,
        active: true,
      },
    });
  }
  return user;
}

function sessao(user: { id: string; role: string } | null, tenantId?: string) {
  vi.mocked(auth).mockResolvedValue(
    (user
      ? { user: { id: user.id, role: user.role, name: "Teste", tenantId } }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const url = (path: string, qs = "") =>
  new NextRequest(`http://localhost/api/painel/monitoramento/${path}${qs}`);

beforeEach(async () => {
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  await tenant(TENANT_A);
  await tenant(TENANT_B);
});

afterEach(async () => {
  const users = criados.users.splice(0);
  const tenants = criados.tenants.splice(0);
  if (users.length) {
    await prisma.userPresenceSession.deleteMany({
      where: { userId: { in: users } },
    });
    await prisma.userActiveDaily.deleteMany({
      where: { userId: { in: users } },
    });
    await prisma.userAccessEvent.deleteMany({
      where: { userId: { in: users } },
    });
    await prisma.userActivityEvent.deleteMany({
      where: { userId: { in: users } },
    });
    await prisma.tenantMembership.deleteMany({
      where: { userId: { in: users } },
    });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
  if (tenants.length) {
    await prisma.userAccessEvent.deleteMany({
      where: { tenantId: { in: tenants } },
    });
    await prisma.userActivityEvent.deleteMany({
      where: { tenantId: { in: tenants } },
    });
    await prisma.tenantMembership.deleteMany({
      where: { tenantId: { in: tenants } },
    });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
  }
  vi.restoreAllMocks();
});

describe("autorização — acesso direto à API", () => {
  const rotas: [string, (req: NextRequest) => Promise<Response>][] = [
    ["resumo", resumo],
    ["atividades", atividades],
    ["acessos", acessos],
    ["sessoes", sessoesGet],
  ];

  it("sem sessão: 401 em todas as rotas", async () => {
    sessao(null);
    for (const [nome, handler] of rotas) {
      expect((await handler(url(nome))).status, nome).toBe(401);
    }
  });

  it("colaborador: 403 em todas as rotas", async () => {
    const user = await usuario({
      role: "colaborador",
      membership: { tenantId: TENANT_A, role: "member" },
    });
    sessao({ id: user.id, role: "colaborador" }, TENANT_A);
    for (const [nome, handler] of rotas) {
      expect((await handler(url(nome))).status, nome).toBe(403);
    }
  });

  it("administrador operacional SEM propriedade: 403", async () => {
    const user = await usuario({
      role: "admin",
      membership: { tenantId: TENANT_A, role: "member" },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    for (const [nome, handler] of rotas) {
      expect((await handler(url(nome))).status, nome).toBe(403);
    }
  });

  it("dono da conta: 200", async () => {
    const user = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    for (const [nome, handler] of rotas) {
      expect((await handler(url(nome))).status, nome).toBe(200);
    }
  });

  it("Master: 200", async () => {
    const user = await usuario({ master: true });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    expect((await resumo(url("resumo"))).status).toBe(200);
  });
});

describe("isolamento entre tenants", () => {
  it("o dono de um tenant não vê atividade nem acesso do outro", async () => {
    const dono = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    const alheio = await usuario({
      membership: { tenantId: TENANT_B, role: "owner" },
    });

    await recordActivity({
      tenantId: TENANT_B,
      userId: alheio.id,
      type: "LOGIN",
      module: "acesso",
    });
    await recordAccess({
      tenantId: TENANT_B,
      userId: alheio.id,
      kind: "LOGIN_SUCCESS",
    });

    sessao({ id: dono.id, role: "admin" }, TENANT_A);
    const atv = await (await atividades(url("atividades"))).json();
    expect(atv.items).toEqual([]);
    const acs = await (await acessos(url("acessos"))).json();
    expect(acs.items).toEqual([]);

    // O dono do OUTRO tenant enxerga o próprio.
    sessao({ id: alheio.id, role: "admin" }, TENANT_B);
    const atvB = await (await atividades(url("atividades"))).json();
    expect(atvB.items.length).toBeGreaterThan(0);
  });

  it("revogar usuário de outro tenant: 404, não 200 silencioso", async () => {
    const dono = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    const alheio = await usuario({
      membership: { tenantId: TENANT_B, role: "member" },
    });
    sessao({ id: dono.id, role: "admin" }, TENANT_A);

    const req = new NextRequest(
      "http://localhost/api/painel/monitoramento/sessoes",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: alheio.id }),
      },
    );
    const res = await revogar(req);
    expect(res.status).toBe(404);

    const depois = await prisma.user.findUniqueOrThrow({
      where: { id: alheio.id },
      select: { sessionsValidFrom: true },
    });
    expect(depois.sessionsValidFrom).toBeNull(); // nada foi revogado
  });
});

describe("presença — só a própria", () => {
  it("a batida registra o usuário da SESSÃO, sem aceitar id no corpo", async () => {
    const user = await usuario({
      membership: { tenantId: TENANT_A, role: "member" },
      role: "colaborador",
    });
    const outro = await usuario({
      membership: { tenantId: TENANT_A, role: "member" },
      role: "colaborador",
    });
    sessao({ id: user.id, role: "colaborador" }, TENANT_A);

    const req = new NextRequest(
      "http://localhost/api/painel/monitoramento/presenca",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Tentativa de marcar presença de terceiro: o schema é `.strict()`,
        // então o corpo inteiro é recusado.
        body: JSON.stringify({ userId: outro.id }),
      },
    );
    expect((await presenca(req)).status).toBe(400);

    const limpo = new NextRequest(
      "http://localhost/api/painel/monitoramento/presenca",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect((await presenca(limpo)).status).toBe(200);

    const sessoes = await prisma.userPresenceSession.findMany({
      where: { tenantId: TENANT_A },
      select: { userId: true },
    });
    expect(sessoes.map((s) => s.userId)).toEqual([user.id]);
    expect(sessoes.map((s) => s.userId)).not.toContain(outro.id);
  });

  it("qualquer usuário consulta as PRÓPRIAS sessões", async () => {
    const user = await usuario({
      role: "colaborador",
      membership: { tenantId: TENANT_A, role: "member" },
    });
    sessao({ id: user.id, role: "colaborador" }, TENANT_A);
    const res = await sessoesGet(url("sessoes", "?minhas=1"));
    expect(res.status).toBe(200);
  });
});

describe("segredos nunca entram na trilha", () => {
  it("falha de login guarda o e-mail tentado, jamais a senha", async () => {
    await recordAccess({
      tenantId: TENANT_A,
      kind: "LOGIN_FAILED",
      emailAttempted: "ALVO@Exemplo.test",
      ip: "203.0.113.9",
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/141.0 Safari/537.36",
    });

    const dono = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    sessao({ id: dono.id, role: "admin" }, TENANT_A);
    const body = await (await acessos(url("acessos"))).json();
    const linha = body.items.find(
      (i: { kind: string }) => i.kind === "LOGIN_FAILED",
    );
    expect(linha.emailAttempted).toBe("alvo@exemplo.test"); // normalizado
    expect(linha.client).toBe("Chrome · Windows"); // resumo, não UA cru

    const serializado = JSON.stringify(body);
    for (const proibido of [
      "password",
      "senha",
      "token",
      "Mozilla",
      "secret",
    ]) {
      expect(serializado.toLowerCase()).not.toContain(proibido.toLowerCase());
    }
  });
});

describe("período", () => {
  it("janela absurda é recusada em vez de varrer a trilha inteira", async () => {
    const dono = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    sessao({ id: dono.id, role: "admin" }, TENANT_A);
    const res = await atividades(
      url("atividades", "?de=2000-01-01&ate=2026-01-01"),
    );
    expect(res.status).toBe(400);
  });
});
