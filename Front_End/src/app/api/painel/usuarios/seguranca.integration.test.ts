/**
 * Gestão de usuários com DOIS tenants, contra as rotas reais (auditoria F11).
 *
 * Só a SESSÃO (`auth()`), o COOKIE do tenant-alvo do Master e o registro de erro
 * são simulados. Guards, prova de vínculo, repositório e Postgres são os de
 * verdade.
 *
 * O defeito: as rotas provavam que quem PEDE é dono ou Master, e depois agiam
 * sobre qualquer `id` — trocar a senha, o e-mail, o papel, apagar, desligar o
 * 2FA, ler o salário e gravar a jornada de quem é de OUTRO tenant.
 *
 * A suíte é uma TABELA: cada operação sensível é exercida contra cada tipo de
 * alvo, e a asserção é sempre a mesma — o status esperado E o estado do alvo
 * (conta, vínculos de espaço, jornada) idêntico ao de antes. Recusar mas ainda
 * gravar uma parte seria pior que não recusar.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- painel/usuarios/seguranca.integration
 */

import { randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));
const cookieStore = { value: undefined as string | undefined };
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "lf_admin_tenant" && cookieStore.value
        ? { name, value: cookieStore.value }
        : undefined,
  }),
}));
// `handleApiError` registra o erro inesperado. Simulado para não deixar linha no
// banco de teste — e para provar QUE o erro foi registrado (caso do tenant padrão
// em branco).
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return { ...actual, logError: vi.fn().mockResolvedValue(undefined) };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { logError } from "@backend/lib/observability/logger";
import { GET as listar, POST as criar } from "./route";
import { PATCH as editar, DELETE as apagar } from "./[id]/route";
import { POST as desligar2fa } from "./[id]/2fa/disable/route";
import { GET as lerVinculos } from "./[id]/vinculos/route";
import { GET as lerHorario, PUT as gravarHorario } from "./[id]/horario/route";
import { installAgencyTenant } from "../../../../../../test/agency-tenant";

const sfx = randomUUID().slice(0, 8);
const TA = `seg-a-${sfx}`;
const TB = `seg-b-${sfx}`;
const TC = `seg-c-${sfx}`;
// I.2: TA faz o papel da agência; os demais tenants viram "outro tenant".
installAgencyTenant(TA);
/** O tenant padrão real da instalação (a agência em produção). */
const PADRAO_AGENCIA = "leadforge";
const SENHA_ORIGINAL = "senha-original-do-alvo";

const criados = { users: [] as string[], tenants: [] as string[] };

async function tenant(id: string) {
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  criados.tenants.push(id);
}

type Vinculo = [tenantId: string, role: "owner" | "member", active?: boolean];

async function usuario(
  opts: {
    role?: string;
    master?: boolean;
    active?: boolean;
    tenants?: Vinculo[];
    doisFatores?: boolean;
  } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@seg.test`,
      password: SENHA_ORIGINAL,
      name: "Fixture Segurança",
      role: opts.role ?? "colaborador",
      isMasterAdmin: opts.master ?? false,
      active: opts.active ?? true,
      twoFactorEnabled: opts.doisFatores ?? false,
      twoFactorSecret: opts.doisFatores ? "segredo-de-teste" : null,
    },
  });
  criados.users.push(user.id);
  for (const [tenantId, role, active] of opts.tenants ?? []) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: user.id, role, active: active ?? true },
    });
  }
  return user;
}

function sessao(
  user: { id: string; role: string } | null,
  tenantId?: string,
): void {
  vi.mocked(auth).mockResolvedValue(
    (user
      ? { user: { id: user.id, role: user.role, tenantId } }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

/** Dono do tenant (papel global admin, como o dono real) já com a sessão armada. */
async function dono(tenantId: string) {
  const u = await usuario({ role: "admin", tenants: [[tenantId, "owner"]] });
  sessao(u, tenantId);
  return u;
}

const req = (method: string, id: string, sufixo = "", body?: unknown) =>
  new NextRequest(`http://localhost/api/painel/usuarios/${id}${sufixo}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const HORARIO = {
  workDays: [1, 2, 3, 4, 5],
  workStart: "08:00",
  workEnd: "18:00",
  breaks: [],
  autoPause: true,
  autoCloseAtEnd: true,
  weeklyTargetMinutes: null,
};

/** Tudo que uma operação poderia alterar no alvo. */
async function estado(id: string) {
  const [conta, vinculos, jornada] = await Promise.all([
    prisma.user.findUnique({ where: { id } }),
    prisma.userSpaceRole.findMany({
      where: { userId: id },
      orderBy: { id: "asc" },
    }),
    prisma.workSchedule.findMany({ where: { userId: id } }),
  ]);
  // `Invoice.userSpaceRoleId` é FK solta (sem relação): o salário vira despesa
  // recorrente no Financeiro, e um pedido negado não pode criar nenhuma.
  const financeiro = await prisma.invoice.count({
    where: { userSpaceRoleId: { in: vinculos.map((v) => v.id) } },
  });
  return JSON.parse(JSON.stringify({ conta, vinculos, jornada, financeiro }));
}

/** Um alvo com dado sensível de verdade: 2FA ligado e salário cadastrado. */
async function alvo(tenants: Vinculo[], extra: { master?: boolean } = {}) {
  const u = await usuario({ tenants, doisFatores: true, master: extra.master });
  await prisma.userSpaceRole.create({
    data: { userId: u.id, space: "marketing", tipo: "CLT", salary: 4321.5 },
  });
  return u;
}

interface Operacao {
  nome: string;
  /** `gerir` exige poder de escrita/dado sensível; `ler` só ser membro. */
  tipo: "gerir" | "ler";
  /** Só faz sentido negar: no caso permitido o corpo não é um pedido válido. */
  soNegacao?: boolean;
  rodar: (id: string) => Promise<Response>;
}

const OPERACOES: Operacao[] = [
  {
    nome: "PATCH senha",
    tipo: "gerir",
    rodar: (id) =>
      editar(req("PATCH", id, "", { password: "senha-nova-123" }), ctx(id)),
  },
  {
    nome: "PATCH e-mail",
    tipo: "gerir",
    rodar: (id) =>
      editar(
        req("PATCH", id, "", { email: `${randomUUID()}@troca.test` }),
        ctx(id),
      ),
  },
  {
    nome: "PATCH papel",
    tipo: "gerir",
    rodar: (id) => editar(req("PATCH", id, "", { role: "admin" }), ctx(id)),
  },
  {
    nome: "PATCH desligar",
    tipo: "gerir",
    rodar: (id) => editar(req("PATCH", id, "", { active: false }), ctx(id)),
  },
  {
    nome: "PATCH com vínculos (salário → Financeiro)",
    tipo: "gerir",
    soNegacao: true,
    rodar: (id) =>
      editar(
        req("PATCH", id, "", {
          name: "Nome Trocado",
          vinculos: [{ space: "marketing", tipo: "CLT", salary: 99999 }],
        }),
        ctx(id),
      ),
  },
  {
    nome: "DELETE",
    tipo: "gerir",
    rodar: (id) => apagar(req("DELETE", id), ctx(id)),
  },
  {
    nome: "2FA disable",
    tipo: "gerir",
    rodar: (id) => desligar2fa(req("POST", id, "/2fa/disable"), ctx(id)),
  },
  {
    nome: "vínculos (salário)",
    tipo: "gerir",
    rodar: (id) => lerVinculos(req("GET", id, "/vinculos"), ctx(id)),
  },
  {
    nome: "horário GET",
    tipo: "ler",
    rodar: (id) => lerHorario(req("GET", id, "/horario"), ctx(id)),
  },
  {
    nome: "horário PUT",
    tipo: "gerir",
    rodar: (id) => gravarHorario(req("PUT", id, "/horario", HORARIO), ctx(id)),
  },
];

beforeEach(async () => {
  cookieStore.value = undefined;
  vi.mocked(logError).mockClear();
  await tenant(TA);
  await tenant(TB);
  await tenant(TC);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  const users = criados.users.splice(0);
  await prisma.workSchedule.deleteMany({ where: { userId: { in: users } } });
  await prisma.userSpaceRole.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

// ---------------------------------------------------------------------------
// A TABELA: operação × tipo de alvo
// ---------------------------------------------------------------------------

describe("alvo que NÃO é do tenant do ator: 404, e nada é gravado", () => {
  const CASOS: [
    string,
    (contexto: "A" | "B") => Promise<{ id: string }>,
    number?,
  ][] = [
    ["membro de OUTRO tenant", () => alvo([[TB, "member"]])],
    [
      "legado: nunca teve vínculo com tenant nenhum",
      // I.2: o legado pertence ao tenant padrão, que é a agência. O ator (dono
      // de A) não é da agência: a recusa vem do guard (403), antes do alvo.
      () => {
        vi.stubEnv("DEFAULT_TENANT_ID", PADRAO_AGENCIA);
        return alvo([]);
      },
      403,
    ],
    ["vínculo REVOGADO neste tenant", () => alvo([[TA, "member", false]])],
    [
      "vínculo ativo só em outro tenant, revogado neste",
      () =>
        alvo([
          [TA, "member", false],
          [TB, "member"],
        ]),
    ],
  ];

  for (const [descricao, criarAlvo, esperado = 404] of CASOS) {
    describe(descricao, () => {
      for (const op of OPERACOES) {
        it(`${op.nome} → ${esperado} e o alvo fica idêntico`, async () => {
          const a = await criarAlvo("A");
          await dono(TA);
          const antes = await estado(a.id);

          const res = await op.rodar(a.id);

          expect(res.status).toBe(esperado);
          expect(await estado(a.id)).toEqual(antes);
        });
      }
    });
  }

  it("o MASTER também não alcança o legado: sem vínculo, sem tenant por suposição", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", PADRAO_AGENCIA); // o legado é do padrão, não de A
    const legado = await alvo([]);
    const master = await usuario({
      role: "admin",
      master: true,
      tenants: [[TA, "owner"]],
    });
    sessao(master, TA);
    const antes = await estado(legado.id);

    for (const op of OPERACOES) {
      expect((await op.rodar(legado.id)).status, op.nome).toBe(404);
    }
    expect(await estado(legado.id)).toEqual(antes);
  });

  it("id, corpo, cookie e claim NÃO substituem a prova: dono de B, alvo de A", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", TB); // I.2: B faz o papel da agência aqui
    const a = await alvo([[TA, "member"]]);
    const donoB = await usuario({ role: "admin", tenants: [[TB, "owner"]] });
    sessao(donoB, TB);
    cookieStore.value = TA; // cookie de tenant: só vale para Master
    const antes = await estado(a.id);

    const res = await editar(
      req("PATCH", a.id, "", { password: "senha-nova-123", tenantId: TA }),
      ctx(a.id),
    );

    expect(res.status).toBe(404);
    expect(await estado(a.id)).toEqual(antes);
  });

  it("token que AFIRMA o tenant de A, sendo dono só de B: 403 antes de qualquer alvo", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", TB); // I.2: B faz o papel da agência aqui
    const a = await alvo([[TA, "member"]]);
    const donoB = await usuario({ role: "admin", tenants: [[TB, "owner"]] });
    sessao(donoB, TA);
    const antes = await estado(a.id);

    const res = await editar(
      req("PATCH", a.id, "", { password: "senha-nova-123" }),
      ctx(a.id),
    );

    expect(res.status).toBe(403);
    expect(await estado(a.id)).toEqual(antes);
  });
});

describe("alvo do PRÓPRIO tenant, gerível: a operação acontece", () => {
  for (const op of OPERACOES.filter((o) => !o.soNegacao)) {
    it(`${op.nome} → 200`, async () => {
      const a = await alvo([[TA, "member"]]);
      await dono(TA);

      const res = await op.rodar(a.id);

      expect(res.status).toBe(200);
    });
  }

  it("a senha trocada é a nova, e só a do alvo muda", async () => {
    const a = await alvo([[TA, "member"]]);
    const outro = await alvo([[TA, "member"]]);
    await dono(TA);

    await OPERACOES[0].rodar(a.id);

    const u = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
    expect(await bcrypt.compare("senha-nova-123", u.password ?? "")).toBe(true);
    const o = await prisma.user.findUniqueOrThrow({ where: { id: outro.id } });
    expect(o.password).toBe(SENHA_ORIGINAL);
  });

  it("DELETE apaga de verdade, e o vínculo de espaço vai junto", async () => {
    const a = await alvo([[TA, "member"]]);
    await dono(TA);

    expect((await OPERACOES[5].rodar(a.id)).status).toBe(200);

    expect(await prisma.user.findUnique({ where: { id: a.id } })).toBeNull();
    expect(await prisma.userSpaceRole.count({ where: { userId: a.id } })).toBe(
      0,
    );
  });

  it("a própria conta não se apaga", async () => {
    const eu = await dono(TA);

    const res = await apagar(req("DELETE", eu.id), ctx(eu.id));

    expect(res.status).toBe(403);
    expect(
      await prisma.user.findUnique({ where: { id: eu.id } }),
    ).not.toBeNull();
  });

  it("I.2: a jornada do PRÓPRIO usuário sem NENHUM vínculo com a agência é recusada (403)", async () => {
    const legado = await usuario({ role: "colaborador" });
    sessao(legado);

    const ver = await lerHorario(
      req("GET", legado.id, "/horario"),
      ctx(legado.id),
    );
    const gravar = await gravarHorario(
      req("PUT", legado.id, "/horario", HORARIO),
      ctx(legado.id),
    );

    // I.2 (D38): sem vínculo com a agência não há acesso a estas rotas, nem à
    // própria jornada. O legado real (membro do tenant padrão) segue operando,
    // coberto no grupo "conta LEGADA no tenant padrão".
    expect(ver.status).toBe(403);
    expect(gravar.status).toBe(403);
  });
});

describe("conta compartilhada entre tenants, ou Master: só o Master gere", () => {
  it("dono de A NÃO altera quem também é membro de B — nenhuma operação de escrita", async () => {
    const compartilhado = await alvo([
      [TA, "member"],
      [TB, "member"],
    ]);
    await dono(TA);
    const antes = await estado(compartilhado.id);

    for (const op of OPERACOES.filter((o) => o.tipo === "gerir")) {
      expect((await op.rodar(compartilhado.id)).status, op.nome).toBe(403);
    }

    expect(await estado(compartilhado.id)).toEqual(antes);
  });

  it("…mas VÊ a jornada dele: ser membro basta para ler", async () => {
    const compartilhado = await alvo([
      [TA, "member"],
      [TB, "member"],
    ]);
    await dono(TA);

    const res = await OPERACOES.find((o) => o.nome === "horário GET")!.rodar(
      compartilhado.id,
    );

    expect(res.status).toBe(200);
  });

  it("dono de A NÃO altera um Master, mesmo membro de A", async () => {
    const master = await alvo([[TA, "member"]], { master: true });
    await dono(TA);
    const antes = await estado(master.id);

    for (const op of OPERACOES.filter((o) => o.tipo === "gerir")) {
      expect((await op.rodar(master.id)).status, op.nome).toBe(403);
    }

    expect(await estado(master.id)).toEqual(antes);
  });

  it("o Master altera a conta compartilhada e outro Master", async () => {
    const compartilhado = await alvo([
      [TA, "member"],
      [TB, "member"],
    ]);
    const outroMaster = await alvo([[TA, "member"]], { master: true });
    const eu = await usuario({
      role: "admin",
      master: true,
      tenants: [[TA, "owner"]],
    });
    sessao(eu, TA);

    for (const alvoId of [compartilhado.id, outroMaster.id]) {
      const res = await OPERACOES[0].rodar(alvoId);
      expect(res.status, alvoId).toBe(200);
    }
  });
});

describe("Master alternando de tenant: o alvo tem que ser do tenant ESCOLHIDO", () => {
  it("com o cookie em B, o Master alcança o alvo de B e NÃO o de A", async () => {
    const deA = await alvo([[TA, "member"]]);
    const deB = await alvo([[TB, "member"]]);
    const master = await usuario({
      role: "admin",
      master: true,
      tenants: [[TA, "owner"]],
    });
    sessao(master, TA);
    cookieStore.value = TB;
    const antesA = await estado(deA.id);

    expect((await OPERACOES[0].rodar(deB.id)).status).toBe(200);
    expect((await OPERACOES[0].rodar(deA.id)).status).toBe(404);
    expect(await estado(deA.id)).toEqual(antesA);
  });

  it("sem cookie, age no próprio tenant; trocar o cookie muda o alcance", async () => {
    const deA = await alvo([[TA, "member"]]);
    const deB = await alvo([[TB, "member"]]);
    const master = await usuario({
      role: "admin",
      master: true,
      tenants: [[TA, "owner"]],
    });
    sessao(master, TA);

    expect((await OPERACOES[0].rodar(deB.id)).status).toBe(404);
    expect((await OPERACOES[0].rodar(deA.id)).status).toBe(200);
    cookieStore.value = TB;
    expect((await OPERACOES[0].rodar(deB.id)).status).toBe(200);
  });

  it("Master legado (sem nenhum vínculo) opera no tenant do contexto, provado como ativo", async () => {
    const deA = await alvo([[TA, "member"]]);
    const master = await usuario({ role: "admin", master: true });
    sessao(master, TA);

    expect((await OPERACOES[0].rodar(deA.id)).status).toBe(200);
  });
});

describe("quem PEDE: vínculo revogado, legado e papel", () => {
  it("dono com o vínculo REVOGADO: 403 em tudo, com o token ainda válido", async () => {
    const a = await alvo([[TA, "member"]]);
    const revogado = await usuario({
      role: "admin",
      tenants: [[TA, "owner", false]],
    });
    sessao(revogado, TA);
    const antes = await estado(a.id);

    for (const op of OPERACOES.filter((o) => o.tipo === "gerir")) {
      expect((await op.rodar(a.id)).status, op.nome).toBe(403);
    }
    expect(await estado(a.id)).toEqual(antes);
  });

  it("admin LEGADO (sem vínculo, não é dono): 403 — a lista também exige vínculo", async () => {
    const legadoAdmin = await usuario({ role: "admin" });
    sessao(legadoAdmin, TA);

    const lista = await listar();
    const ed = await OPERACOES[0].rodar((await alvo([[TA, "member"]])).id);

    expect(lista.status).toBe(403);
    expect(ed.status).toBe(403);
  });

  it("admin do painel que NÃO é dono: lê a equipe do tenant, mas não escreve", async () => {
    const a = await alvo([[TA, "member"]]);
    const admin = await usuario({ role: "admin", tenants: [[TA, "member"]] });
    sessao(admin, TA);

    expect((await listar()).status).toBe(200);
    expect((await OPERACOES[0].rodar(a.id)).status).toBe(403);
  });

  it("colaborador: 403 na lista e nas operações", async () => {
    const a = await alvo([[TA, "member"]]);
    const colab = await usuario({ tenants: [[TA, "member"]] });
    sessao(colab, TA);

    expect((await listar()).status).toBe(403);
    expect((await OPERACOES[0].rodar(a.id)).status).toBe(403);
  });

  it("sem sessão: 401", async () => {
    const a = await alvo([[TA, "member"]]);
    sessao(null);

    expect((await listar()).status).toBe(401);
    expect((await OPERACOES[0].rodar(a.id)).status).toBe(401);
  });
});

describe("a lista é do tenant", () => {
  it("dono de A vê os membros de A (A é a agência, logo o legado também) — não os de B, nem o revogado", async () => {
    const deA = await usuario({ tenants: [[TA, "member"]] });
    const deB = await usuario({ tenants: [[TB, "member"]] });
    const legado = await usuario({});
    const revogado = await usuario({ tenants: [[TA, "member", false]] });
    await dono(TA);

    const { users } = (await (await listar()).json()) as {
      users: { id: string }[];
    };
    const ids = users.map((u) => u.id);

    expect(ids).toContain(deA.id);
    for (const fora of [deB.id, revogado.id]) {
      expect(ids).not.toContain(fora);
    }
    // I.2: o legado pertence ao tenant padrão, que aqui é A (a agência).
    expect(ids).toContain(legado.id);
  });

  it("a conta compartilhada aparece nos dois tenants — cada dono vê o que é do seu", async () => {
    const compartilhado = await usuario({
      tenants: [
        [TA, "member"],
        [TB, "member"],
      ],
    });
    await dono(TA);
    const emA = ((await (await listar()).json()) as { users: { id: string }[] })
      .users;
    vi.stubEnv("DEFAULT_TENANT_ID", TB); // I.2: B faz o papel da agência
    await dono(TB);
    const emB = ((await (await listar()).json()) as { users: { id: string }[] })
      .users;

    expect(emA.map((u) => u.id)).toContain(compartilhado.id);
    expect(emB.map((u) => u.id)).toContain(compartilhado.id);
  });
});

describe("último administrador — por TENANT, não global", () => {
  it("o único admin de C não sai, mesmo com admins de sobra em A e B", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", TC); // I.2: C faz o papel da agência
    await usuario({ role: "admin", tenants: [[TA, "member"]] });
    await usuario({ role: "admin", tenants: [[TB, "member"]] });
    const donoC = await usuario({ tenants: [[TC, "owner"]] }); // dono não-admin
    const unicoAdmin = await usuario({
      role: "admin",
      tenants: [[TC, "member"]],
    });
    sessao({ id: donoC.id, role: "admin" }, TC);
    const antes = await estado(unicoAdmin.id);

    const apagarUltimo = await apagar(
      req("DELETE", unicoAdmin.id),
      ctx(unicoAdmin.id),
    );
    const rebaixar = await editar(
      req("PATCH", unicoAdmin.id, "", { role: "colaborador" }),
      ctx(unicoAdmin.id),
    );
    const desligar = await editar(
      req("PATCH", unicoAdmin.id, "", { active: false }),
      ctx(unicoAdmin.id),
    );

    expect([apagarUltimo.status, rebaixar.status, desligar.status]).toEqual([
      403, 403, 403,
    ]);
    expect(await estado(unicoAdmin.id)).toEqual(antes);
  });

  it("com um segundo admin no tenant, o primeiro pode sair", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", TC); // I.2: C faz o papel da agência
    const donoC = await usuario({ tenants: [[TC, "owner"]] });
    const a1 = await usuario({ role: "admin", tenants: [[TC, "member"]] });
    await usuario({ role: "admin", tenants: [[TC, "member"]] });
    sessao({ id: donoC.id, role: "admin" }, TC);

    const res = await apagar(req("DELETE", a1.id), ctx(a1.id));

    expect(res.status).toBe(200);
  });

  it("admin de OUTRO tenant não conta como reserva", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", TC); // I.2: C faz o papel da agência
    // O outro admin do tenant C é membro só de B: não sustenta C.
    const donoC = await usuario({ tenants: [[TC, "owner"]] });
    const unico = await usuario({ role: "admin", tenants: [[TC, "member"]] });
    await usuario({ role: "admin", tenants: [[TB, "member"]] });
    sessao({ id: donoC.id, role: "admin" }, TC);

    const res = await apagar(req("DELETE", unico.id), ctx(unico.id));

    expect(res.status).toBe(403);
  });
});

describe("conta LEGADA no tenant padrão: preservada, visível — e sem operação sensível", () => {
  const PADRAO = "leadforge"; // o tenant padrão da instalação (DEFAULT_TENANT_ID ausente)
  // I.2: neste grupo o tenant padrão volta a ser a agência (o que a produção é).
  beforeEach(() => {
    vi.stubEnv("DEFAULT_TENANT_ID", PADRAO);
  });
  const SENSIVEIS = OPERACOES.filter(
    (o) => o.tipo === "gerir" && o.nome !== "horário PUT",
  );

  it("a lista do tenant padrão inclui o legado — ele não some do painel", async () => {
    const legado = await usuario({});
    const membro = await usuario({ tenants: [[PADRAO, "member"]] });
    const deOutro = await usuario({ tenants: [[TB, "member"]] });
    await dono(PADRAO);

    const { users } = (await (await listar()).json()) as {
      users: { id: string }[];
    };
    const ids = users.map((u) => u.id);

    expect(ids).toContain(legado.id);
    expect(ids).toContain(membro.id);
    expect(ids).not.toContain(deOutro.id);
  });

  it("toda operação SENSÍVEL sobre o legado: 403 com o motivo, e nada muda", async () => {
    const legado = await alvo([]);
    await dono(PADRAO);
    const antes = await estado(legado.id);

    for (const op of SENSIVEIS) {
      const res = await op.rodar(legado.id);
      expect(res.status, op.nome).toBe(403);
      expect(((await res.json()) as { error: string }).error, op.nome).toMatch(
        /não tem vínculo comprovado/i,
      );
    }
    expect(await estado(legado.id)).toEqual(antes);
  });

  it("nem o Master altera o legado: sem titularidade provada, sem tenant por suposição", async () => {
    const legado = await alvo([]);
    const master = await usuario({
      role: "admin",
      master: true,
      tenants: [[PADRAO, "owner"]],
    });
    sessao(master, PADRAO);
    const antes = await estado(legado.id);

    for (const op of SENSIVEIS) {
      expect((await op.rodar(legado.id)).status, op.nome).toBe(403);
    }
    expect(await estado(legado.id)).toEqual(antes);
  });

  it("a JORNADA do legado segue operável: ler e gravar (não é dado sensível)", async () => {
    const legado = await alvo([]);
    await dono(PADRAO);

    const ver = await OPERACOES.find((o) => o.nome === "horário GET")!.rodar(
      legado.id,
    );
    const gravar = await OPERACOES.find((o) => o.nome === "horário PUT")!.rodar(
      legado.id,
    );

    expect(ver.status).toBe(200);
    expect(gravar.status).toBe(200);
  });

  it("I.2: admin LEGADO (ator, sem vínculo) é recusado no guard — não lê nem escreve", async () => {
    const legadoAdmin = await usuario({ role: "admin" });
    const alvoMembro = await alvo([[PADRAO, "member"]]);
    sessao(legadoAdmin, PADRAO);

    const lista = await listar();
    const edicao = await OPERACOES[0].rodar(alvoMembro.id);

    // I.2 (D38): admin sem NENHUM vínculo com a agência é recusado já no guard.
    expect(lista.status).toBe(403);
    expect(edicao.status).toBe(403);
  });

  it("I.2: dono de OUTRO tenant não alcança o legado: 403 no guard, nada muda", async () => {
    const legado = await alvo([]);
    const antes = await estado(legado.id);
    await dono(TA); // agência = PADRAO neste grupo: A é "outro tenant"

    for (const op of SENSIVEIS) {
      expect((await op.rodar(legado.id)).status, op.nome).toBe(403);
    }
    expect(await estado(legado.id)).toEqual(antes);
  });
});

describe("DEFAULT_TENANT_ID definido e VAZIO: falha, sem escolher outro tenant", () => {
  it("Master sem vínculo e sem claim de tenant: 500 registrado, e NADA acontece", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", "");
    const a = await alvo([[TA, "member"]]);
    const master = await usuario({ role: "admin", master: true });
    sessao(master); // sem tenantId: só o padrão poderia resolver
    const antes = await estado(a.id);

    const lista = await listar();
    const edicao = await OPERACOES[0].rodar(a.id);
    const criacao = await criar(
      new NextRequest("http://localhost/api/painel/usuarios", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Nova Conta",
          email: `${randomUUID()}@vazio.test`,
          password: "senha-de-teste",
          role: "colaborador",
        }),
      }),
    );

    expect([lista.status, edicao.status, criacao.status]).toEqual([
      500, 500, 500,
    ]);
    expect(await estado(a.id)).toEqual(antes);
    expect(vi.mocked(logError)).toHaveBeenCalled();
    expect(String(vi.mocked(logError).mock.calls[0][0].error)).toMatch(
      /DEFAULT_TENANT_ID/,
    );
  });

  it("espaços em branco contam como vazio", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", "   ");
    const master = await usuario({ role: "admin", master: true });
    sessao(master);

    expect((await listar()).status).toBe(500);
  });

  it("desligar o 2FA de um Master é recusado e o fator permanece", async () => {
    const alvoMaster = await alvo([[TA, "member"]], { master: true });
    const ator = await usuario({
      role: "admin",
      master: true,
      tenants: [[TA, "owner"]],
    });
    sessao(ator, TA);

    const res = await desligar2fa(
      req("POST", alvoMaster.id, "/2fa/disable"),
      ctx(alvoMaster.id),
    );

    expect(res.status).toBe(403);
    const depois = await prisma.user.findUniqueOrThrow({
      where: { id: alvoMaster.id },
    });
    expect(depois.twoFactorEnabled).toBe(true);
  });

  it("I.2: sem o tenant da agência definido nem quem tem vínculo é classificado (falha fechada)", async () => {
    vi.stubEnv("DEFAULT_TENANT_ID", "");
    const a = await alvo([[TA, "member"]]);
    const antes = await estado(a.id);
    await dono(TA);

    expect((await OPERACOES[0].rodar(a.id)).status).toBe(500);
    expect(await estado(a.id)).toEqual(antes);
  });
});
