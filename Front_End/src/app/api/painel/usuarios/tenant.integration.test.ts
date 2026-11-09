/**
 * `POST /api/painel/usuarios` com DOIS tenants, contra a rota real.
 *
 * Só a SESSÃO (`auth()`) e o COOKIE do tenant-alvo são simulados. O guard
 * (`requireTenantAdmin`), a prova de vínculo (`assertTenantMembership`), o
 * repositório e o Postgres são os de verdade.
 *
 * A pergunta desta suíte: em que tenant a conta nova cai — e quem consegue
 * mudar isso. A resposta tem que vir do servidor: da sessão de quem cria e da
 * prova no banco. Corpo da requisição e cookie NUNCA decidem.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- painel/usuarios/tenant.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const cookieStore = { value: undefined as string | undefined };
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "lf_admin_tenant" && cookieStore.value
        ? { name, value: cookieStore.value }
        : undefined,
  }),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { POST } from "./route";
import { installAgencyTenant } from "../../../../../../test/agency-tenant";

const sfx = randomUUID().slice(0, 8);
const TA = `rota-a-${sfx}`;
const TB = `rota-b-${sfx}`;
// I.2: TA faz o papel da agência; os demais tenants viram "outro tenant".
installAgencyTenant(TA);
const PADRAO = getDefaultTenantId();

const criados = { users: [] as string[], emails: [] as string[] };
const tenants: string[] = [];

async function tenant(id: string, active = true) {
  await prisma.tenant.create({ data: { id, slug: id, name: id, active } });
  tenants.push(id);
}

async function usuario(opts: {
  role?: string;
  master?: boolean;
  active?: boolean;
  membership?: { tenantId: string; role: string; active?: boolean };
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Quem cria",
      role: opts.role ?? "admin",
      isMasterAdmin: opts.master ?? false,
      active: opts.active ?? true,
    },
  });
  criados.users.push(user.id);
  if (opts.membership) {
    await prisma.tenantMembership.create({
      data: {
        tenantId: opts.membership.tenantId,
        userId: user.id,
        role: opts.membership.role,
        active: opts.membership.active ?? true,
      },
    });
  }
  return user;
}

function sessao(user: { id: string; role: string }, tenantId?: string) {
  vi.mocked(auth).mockResolvedValue({
    user: { id: user.id, role: user.role, tenantId },
  } as unknown as Awaited<ReturnType<typeof auth>>);
}

/** Cria o dono de um tenant e devolve a sessão dele já armada. */
async function dono(tenantId: string) {
  const u = await usuario({ membership: { tenantId, role: "owner" } });
  sessao({ id: u.id, role: "admin" }, tenantId);
  return u;
}

/**
 * A requisição TERMINA antes de o teste seguir: o cookie do tenant-alvo só é
 * lido depois de vários `await` internos, e mudá-lo enquanto ela voa faria o
 * resultado depender de temporização.
 */
async function criar(body: Record<string, unknown>) {
  const email = `${randomUUID()}@novo.test`;
  criados.emails.push(email);
  const req = new NextRequest("http://localhost/api/painel/usuarios", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Conta Nova",
      email,
      password: "senha-de-teste",
      role: "colaborador",
      spaces: [],
      whatsappSpaces: [],
      active: true,
      ...body,
    }),
  });
  return { email, res: await POST(req) };
}

const vinculosPorEmail = async (email: string) => {
  const u = await prisma.user.findUnique({ where: { email } });
  if (!u) return null;
  return prisma.tenantMembership.findMany({ where: { userId: u.id } });
};

beforeEach(async () => {
  cookieStore.value = undefined;
  await tenant(TA);
  await tenant(TB);
});

afterEach(async () => {
  const users = criados.users.splice(0);
  const emails = criados.emails.splice(0);
  await prisma.user.deleteMany({
    where: { OR: [{ id: { in: users } }, { email: { in: emails } }] },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenants.splice(0) } } });
  vi.restoreAllMocks();
});

describe("a conta cai no tenant de quem cria", () => {
  it("dono do tenant A: 201, e o vínculo é do tenant A (ativo, `member`)", async () => {
    await dono(TA);

    const { email, res } = await criar({});

    expect(res.status).toBe(201);
    const vinculos = await vinculosPorEmail(email);
    expect(vinculos).toHaveLength(1);
    expect(vinculos![0]).toMatchObject({
      tenantId: TA,
      role: "member",
      active: true,
    });
  });

  it("dono do tenant B cria em B, no MESMO teste em que A também tem dono", async () => {
    await dono(TA);
    // I.2: só o tenant que faz o papel da agência atende a rota; B assume o
    // papel aqui para provar que a conta cai no tenant de QUEM cria.
    vi.stubEnv("DEFAULT_TENANT_ID", TB);
    await dono(TB);

    const { email, res } = await criar({});

    expect(res.status).toBe(201);
    expect((await vinculosPorEmail(email))![0].tenantId).toBe(TB);
  });

  it("I.2: dono de tenant que NÃO é a agência recebe 403 e nada é criado", async () => {
    await dono(TA);
    await dono(TB); // agência = TA (installAgencyTenant): TB é "outro tenant"

    const { email, res } = await criar({});

    expect(res.status).toBe(403);
    expect(await vinculosPorEmail(email)).toBeNull();
  });
});

describe("acesso cruzado — corpo e cookie não escolhem o tenant", () => {
  it("`tenantId` de OUTRO tenant no corpo é ignorado: a conta cai no de quem criou", async () => {
    await dono(TA);

    const { email, res } = await criar({ tenantId: TB });

    expect(res.status).toBe(201);
    const vinculos = await vinculosPorEmail(email);
    expect(vinculos).toHaveLength(1);
    expect(vinculos![0].tenantId).toBe(TA);
  });

  it("`memberships`/`role` de vínculo no corpo também não passam: nunca nasce `owner`", async () => {
    await dono(TA);

    const { email, res } = await criar({
      tenantRole: "owner",
      membership: { tenantId: TB, role: "owner" },
    });

    expect(res.status).toBe(201);
    const vinculos = await vinculosPorEmail(email);
    expect(vinculos).toHaveLength(1);
    expect(vinculos![0]).toMatchObject({ tenantId: TA, role: "member" });
  });

  it("dono NÃO-Master com o cookie do tenant B: o cookie é ignorado, cai em A", async () => {
    // O cookie escolhe destino só para quem é Master pelo BANCO.
    await dono(TA);
    cookieStore.value = TB;

    const { email, res } = await criar({});

    expect(res.status).toBe(201);
    expect((await vinculosPorEmail(email))![0].tenantId).toBe(TA);
  });

  it("claim de tenant do JWT que o usuário NÃO tem: recusado, nada é criado", async () => {
    // Dono de A, mas o token afirma B (velho ou forjado).
    const u = await usuario({ membership: { tenantId: TA, role: "owner" } });
    sessao({ id: u.id, role: "admin" }, TB);

    const { email, res } = await criar({});

    expect(res.status).toBe(403);
    expect(await vinculosPorEmail(email)).toBeNull();
  });
});

describe("quem não pode criar", () => {
  it("sem sessão: 401, nada é criado", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);

    const { email, res } = await criar({});

    expect(res.status).toBe(401);
    expect(await vinculosPorEmail(email)).toBeNull();
  });

  it("colaborador: 403", async () => {
    const u = await usuario({
      role: "colaborador",
      membership: { tenantId: TA, role: "member" },
    });
    sessao({ id: u.id, role: "colaborador" }, TA);

    const { email, res } = await criar({});

    expect(res.status).toBe(403);
    expect(await vinculosPorEmail(email)).toBeNull();
  });

  it("admin operacional que NÃO é dono: 403", async () => {
    const u = await usuario({ membership: { tenantId: TA, role: "member" } });
    sessao({ id: u.id, role: "admin" }, TA);

    const { email, res } = await criar({});

    expect(res.status).toBe(403);
    expect(await vinculosPorEmail(email)).toBeNull();
  });

  it("dono de A com vínculo REVOGADO em B e o token apontando para B: 403", async () => {
    // Vínculo REVOGADO em B; ativo em A. Sessão apontando para B.
    const u = await usuario({ membership: { tenantId: TA, role: "owner" } });
    await prisma.tenantMembership.create({
      data: { tenantId: TB, userId: u.id, role: "owner", active: false },
    });
    sessao({ id: u.id, role: "admin" }, TB);

    const { email, res } = await criar({});

    expect(res.status).toBe(403);
    expect(await vinculosPorEmail(email)).toBeNull();
  });
});

describe("vínculo revogado", () => {
  it("dono cujo vínculo foi REVOGADO não cria conta, mesmo com o token ainda válido", async () => {
    const u = await usuario({
      membership: { tenantId: TA, role: "owner", active: false },
    });
    sessao({ id: u.id, role: "admin" }, TA);

    const { email, res } = await criar({});

    expect(res.status).toBe(403);
    expect(await vinculosPorEmail(email)).toBeNull();
    // E a criação recusada não reativou nada.
    const [v] = await prisma.tenantMembership.findMany({
      where: { userId: u.id },
    });
    expect(v.active).toBe(false);
  });

  it("e-mail de conta que teve o vínculo revogado: 409, o vínculo segue revogado", async () => {
    await dono(TA);
    const revogada = await usuario({
      role: "colaborador",
      membership: { tenantId: TA, role: "member", active: false },
    });
    const emailRevogada = revogada.email;
    const req = new NextRequest("http://localhost/api/painel/usuarios", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Mesma Pessoa",
        email: emailRevogada,
        password: "senha-de-teste",
        role: "colaborador",
      }),
    });

    const res = await POST(req);

    expect(res.status).toBe(409);
    const [v] = await prisma.tenantMembership.findMany({
      where: { userId: revogada.id },
    });
    expect(v.active).toBe(false);
  });
});

describe("Master alternando de tenant", () => {
  it("Master com o cookie do tenant B: a conta cai em B — e o vínculo dele (A) não é usado", async () => {
    const master = await usuario({
      master: true,
      membership: { tenantId: TA, role: "owner" },
    });
    sessao({ id: master.id, role: "admin" }, TA);
    cookieStore.value = TB;

    const { email, res } = await criar({});

    expect(res.status).toBe(201);
    const vinculos = await vinculosPorEmail(email);
    expect(vinculos).toHaveLength(1);
    expect(vinculos![0].tenantId).toBe(TB);
  });

  it("Master alterna A → B → A: cada conta cai onde o cookie apontava naquele momento", async () => {
    const master = await usuario({
      master: true,
      membership: { tenantId: TA, role: "owner" },
    });
    sessao({ id: master.id, role: "admin" }, TA);

    cookieStore.value = TA;
    const a1 = await criar({});
    cookieStore.value = TB;
    const b1 = await criar({});
    cookieStore.value = undefined;
    const a2 = await criar({});

    for (const r of [a1, b1, a2]) expect(r.res.status).toBe(201);
    expect((await vinculosPorEmail(a1.email))![0].tenantId).toBe(TA);
    expect((await vinculosPorEmail(b1.email))![0].tenantId).toBe(TB);
    expect((await vinculosPorEmail(a2.email))![0].tenantId).toBe(TA);
  });

  it("Master com o cookie de tenant INATIVO: nunca cria nele", async () => {
    // O guard ignora o cookie de tenant inativo e devolve o tenant do próprio
    // Master. O teste fixa só o que importa: o inativo não recebe conta.
    await tenant(`${TA}-off`, false);
    const master = await usuario({
      master: true,
      membership: { tenantId: TA, role: "owner" },
    });
    sessao({ id: master.id, role: "admin" }, TA);
    cookieStore.value = `${TA}-off`;

    const { email, res } = await criar({});

    expect(res.status).toBe(201);
    const vinculos = await vinculosPorEmail(email);
    expect(vinculos!.map((v) => v.tenantId)).not.toContain(`${TA}-off`);
  });

  it("Master sem NENHUM vínculo (legado) cria no tenant do contexto, sem cair num padrão escondido", async () => {
    // Legado: nunca teve vínculo. O tenant vem do token, e é PROVADO como ativo.
    const master = await usuario({ master: true });
    sessao({ id: master.id, role: "admin" }, TB);

    const { email, res } = await criar({});

    expect(res.status).toBe(201);
    expect((await vinculosPorEmail(email))![0].tenantId).toBe(TB);
  });

  it("Master cujo tenant do contexto está INATIVO: 403, nada é criado", async () => {
    await tenant(`${TB}-off`, false);
    const master = await usuario({ master: true });
    sessao({ id: master.id, role: "admin" }, `${TB}-off`);

    const { email, res } = await criar({});

    expect(res.status).toBe(403);
    expect(await vinculosPorEmail(email)).toBeNull();
  });
});

describe("compatibilidade com o legado", () => {
  it("o tenant padrão da instalação segue funcionando, sem tratamento especial", async () => {
    // O padrão pode nem existir num banco de teste vazio: só é exercitado se
    // existir. Onde existe, o dono dele cria contas nele como qualquer outro.
    const existe = await prisma.tenant.findUnique({ where: { id: PADRAO } });
    if (!existe) return;
    vi.stubEnv("DEFAULT_TENANT_ID", PADRAO); // I.2: o padrão é a agência
    const u = await usuario({
      membership: { tenantId: PADRAO, role: "owner" },
    });
    sessao({ id: u.id, role: "admin" }, PADRAO);

    const { email, res } = await criar({});

    expect(res.status).toBe(201);
    expect((await vinculosPorEmail(email))![0].tenantId).toBe(PADRAO);
  });
});
