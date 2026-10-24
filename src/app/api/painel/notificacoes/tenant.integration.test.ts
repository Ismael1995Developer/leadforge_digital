/**
 * A Central de Notificações com DOIS tenants, contra as rotas reais.
 *
 * Só a SESSÃO (`auth()`) é simulada; `requireAuth`, `getAllowedSpaceIds`, a
 * derivação e a prova do tenant, o repositório e o Postgres são os de verdade.
 *
 * O defeito que isto cobre (auditoria F2): as quatro operações filtravam por
 * uma CONSTANTE de tenant. Notificações de qualquer outro tenant eram gravadas
 * certo e ficavam invisíveis para sempre — a equipe nunca era avisada e o lixo
 * acumulava. A correção deriva o tenant do servidor e o PROVA no banco.
 *
 * Os tenants aqui são sintéticos e NENHUM deles é o padrão da instalação: assim
 * cada caso prova o isolamento entre iguais, e não um tratamento especial do
 * "leadforge". O usuário legado (sem vínculo, no tenant padrão) tem os seus
 * casos à parte, porque é a regressão que a correção não pode causar.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- notificacoes/tenant.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { GET as listar } from "./route";
import { GET as contar } from "./nao-lidas/route";
import { POST as lerTodas } from "./ler-todas/route";
import { POST as lerUma } from "./[id]/ler/route";

const sfx = randomUUID().slice(0, 8);
const TA = `notif-a-${sfx}`;
const TB = `notif-b-${sfx}`;
const PADRAO = getDefaultTenantId();
const SPACE = "myfamily";
const OUTRO_SPACE = "solar";

const criados = { users: [] as string[], tenants: [] as string[] };

async function tenant(id: string, active = true) {
  await prisma.tenant.create({ data: { id, slug: id, name: id, active } });
  criados.tenants.push(id);
}

async function usuario(opts: {
  tenantId?: string;
  membershipActive?: boolean;
  role?: string;
  spaces?: string[];
  master?: boolean;
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Teste",
      role: opts.role ?? "colaborador",
      spaces: opts.spaces ?? [SPACE],
      isMasterAdmin: opts.master ?? false,
    },
  });
  criados.users.push(user.id);
  if (opts.tenantId) {
    await prisma.tenantMembership.create({
      data: {
        tenantId: opts.tenantId,
        userId: user.id,
        role: "member",
        active: opts.membershipActive ?? true,
      },
    });
  }
  return user;
}

/** A sessão AFIRMA um tenant (`claim`); quem decide é o vínculo no banco. */
function sessao(
  user: { id: string; role?: string; spaces?: string[] } | null,
  claim?: string,
) {
  vi.mocked(auth).mockResolvedValue(
    (user
      ? {
          user: {
            id: user.id,
            role: user.role ?? "colaborador",
            spaces: user.spaces ?? [SPACE],
            name: "Teste",
            ...(claim ? { tenantId: claim } : {}),
          },
        }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

async function notificar(opts: {
  userId: string;
  tenantId: string;
  space?: string;
  titulo?: string;
}) {
  return prisma.notification.create({
    data: {
      tenantId: opts.tenantId,
      space: opts.space ?? SPACE,
      userId: opts.userId,
      type: "ticket.created",
      title: opts.titulo ?? "Novo chamado",
      message: "msg",
      entityType: "ticket",
      entityId: `tkt-${randomUUID().slice(0, 6)}`,
    },
  });
}

const get = (url: string) => new NextRequest(`http://localhost${url}`);
const ler = (id: string) =>
  lerUma(
    new NextRequest(`http://localhost/api/painel/notificacoes/${id}/ler`, {
      method: "POST",
    }),
    { params: Promise.resolve({ id }) },
  );

const naoLida = async (id: string) =>
  (await prisma.notification.findUniqueOrThrow({ where: { id } })).readAt ===
  null;

beforeEach(async () => {
  await tenant(TA);
  await tenant(TB);
  // O tenant padrão existe no banco de teste; a criação é idempotente.
  await prisma.tenant.upsert({
    where: { id: PADRAO },
    create: { id: PADRAO, slug: PADRAO, name: PADRAO },
    update: {},
  });
});

afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: { in: criados.users } } });
  await prisma.tenant.deleteMany({ where: { id: { in: criados.tenants } } });
  criados.users = [];
  criados.tenants = [];
});

describe("cada tenant enxerga as PRÓPRIAS notificações (o defeito do F2)", () => {
  it("o usuário do tenant B — que não é o padrão — vê, conta e lê a sua", async () => {
    const b = await usuario({ tenantId: TB });
    const n = await notificar({ userId: b.id, tenantId: TB });
    sessao(b, TB);

    // Lista.
    const lista = await (await listar(get("/api/painel/notificacoes"))).json();
    expect(lista.notifications.map((x: { id: string }) => x.id)).toEqual([
      n.id,
    ]);
    // Contador.
    expect(await (await contar()).json()).toEqual({ count: 1 });
    // Marcar como lida.
    expect((await ler(n.id)).status).toBe(200);
    expect(await naoLida(n.id)).toBe(false);
    expect(await (await contar()).json()).toEqual({ count: 0 });
  });

  it("sem a claim no token, o tenant vem do vínculo no banco", async () => {
    const b = await usuario({ tenantId: TB });
    const n = await notificar({ userId: b.id, tenantId: TB });
    sessao(b); // sem `tenantId` na claim

    const lista = await (await listar(get("/api/painel/notificacoes"))).json();
    expect(lista.notifications.map((x: { id: string }) => x.id)).toEqual([
      n.id,
    ]);
  });

  it("dois tenants, dois usuários: cada um vê SÓ a sua", async () => {
    const a = await usuario({ tenantId: TA });
    const b = await usuario({ tenantId: TB });
    const na = await notificar({ userId: a.id, tenantId: TA, titulo: "do A" });
    const nb = await notificar({ userId: b.id, tenantId: TB, titulo: "do B" });

    sessao(a, TA);
    const listaA = await (await listar(get("/api/painel/notificacoes"))).json();
    expect(listaA.notifications.map((x: { id: string }) => x.id)).toEqual([
      na.id,
    ]);

    sessao(b, TB);
    const listaB = await (await listar(get("/api/painel/notificacoes"))).json();
    expect(listaB.notifications.map((x: { id: string }) => x.id)).toEqual([
      nb.id,
    ]);
  });
});

describe("acesso cruzado entre tenants", () => {
  it("A não marca como lida a notificação de B — 404, e ela continua NÃO LIDA", async () => {
    const a = await usuario({ tenantId: TA });
    const b = await usuario({ tenantId: TB });
    const nb = await notificar({ userId: b.id, tenantId: TB });

    sessao(a, TA);
    const res = await ler(nb.id);

    expect(res.status).toBe(404);
    expect(await naoLida(nb.id)).toBe(true);
  });

  it("linha endereçada a A mas gravada no tenant B (dado inconsistente): A não vê, não conta e não lê", async () => {
    // O cenário que uma constante de tenant esconderia: o filtro de USUÁRIO
    // sozinho não basta — o de TENANT também tem que barrar.
    const a = await usuario({ tenantId: TA });
    const cruzada = await notificar({ userId: a.id, tenantId: TB });
    sessao(a, TA);

    const lista = await (await listar(get("/api/painel/notificacoes"))).json();
    expect(lista.notifications).toEqual([]);
    expect(await (await contar()).json()).toEqual({ count: 0 });
    expect((await ler(cruzada.id)).status).toBe(404);
    expect(await await (await lerTodas()).json()).toEqual({ count: 0 });
    expect(await naoLida(cruzada.id)).toBe(true);
  });

  it("'ler todas' só toca o tenant da sessão — o de outro tenant do MESMO usuário fica intacto", async () => {
    const u = await usuario({ tenantId: TA });
    await prisma.tenantMembership.create({
      data: { tenantId: TB, userId: u.id, role: "member", active: true },
    });
    const emA1 = await notificar({ userId: u.id, tenantId: TA });
    const emA2 = await notificar({ userId: u.id, tenantId: TA });
    const emB = await notificar({ userId: u.id, tenantId: TB });
    sessao(u, TA);

    const r = await (await lerTodas()).json();

    expect(r).toEqual({ count: 2 });
    expect(await naoLida(emA1.id)).toBe(false);
    expect(await naoLida(emA2.id)).toBe(false);
    expect(await naoLida(emB.id)).toBe(true);
  });

  it("tenantId, userId e space na query NÃO alteram o escopo", async () => {
    const a = await usuario({ tenantId: TA });
    const b = await usuario({ tenantId: TB });
    const nb = await notificar({ userId: b.id, tenantId: TB });
    sessao(a, TA);

    const res = await listar(
      get(
        `/api/painel/notificacoes?tenantId=${TB}&userId=${b.id}&space=${SPACE}`,
      ),
    );

    expect((await res.json()).notifications).toEqual([]);
    expect(await naoLida(nb.id)).toBe(true);
  });

  it("ids inexistentes e de outro tenant dão a MESMA resposta (não confirma existência)", async () => {
    const a = await usuario({ tenantId: TA });
    const b = await usuario({ tenantId: TB });
    const nb = await notificar({ userId: b.id, tenantId: TB });
    sessao(a, TA);

    const doOutro = await ler(nb.id);
    const inexistente = await ler("id-que-nao-existe");

    expect(doOutro.status).toBe(404);
    expect(inexistente.status).toBe(404);
    expect(await doOutro.json()).toEqual(await inexistente.json());
  });
});

describe("o tenant é PROVADO, não só lido do token", () => {
  it("claim de um tenant do qual o usuário NÃO é membro (token forjado): 403 nas quatro rotas", async () => {
    const a = await usuario({ tenantId: TA });
    const b = await usuario({ tenantId: TB });
    const nb = await notificar({ userId: b.id, tenantId: TB });
    sessao(a, TB); // A afirma ser do tenant B

    expect((await listar(get("/api/painel/notificacoes"))).status).toBe(403);
    expect((await contar()).status).toBe(403);
    expect((await lerTodas()).status).toBe(403);
    expect((await ler(nb.id)).status).toBe(403);
    expect(await naoLida(nb.id)).toBe(true);
  });

  it("vínculo revogado depois do login (claim velha): 403, não lê mais nada daquele tenant", async () => {
    const a = await usuario({ tenantId: TA, membershipActive: false });
    await notificar({ userId: a.id, tenantId: TA });
    sessao(a, TA);

    expect((await listar(get("/api/painel/notificacoes"))).status).toBe(403);
    expect((await contar()).status).toBe(403);
  });

  it("tenant desativado: 403", async () => {
    const off = `notif-off-${sfx}`;
    await tenant(off, false);
    const a = await usuario({ tenantId: off });
    sessao(a, off);

    expect((await contar()).status).toBe(403);
  });

  it("tenant inexistente na claim: 403", async () => {
    const a = await usuario({ tenantId: TA });
    sessao(a, "tenant-que-nao-existe");

    expect((await listar(get("/api/painel/notificacoes"))).status).toBe(403);
  });

  it("Master NÃO ganha acesso às notificações de outro tenant — notificação é pessoal", async () => {
    const master = await usuario({ tenantId: TA, master: true, role: "admin" });
    const b = await usuario({ tenantId: TB });
    const nb = await notificar({ userId: b.id, tenantId: TB });

    sessao(master, TB); // Master afirmando o tenant B
    expect((await listar(get("/api/painel/notificacoes"))).status).toBe(403);
    expect((await ler(nb.id)).status).toBe(403);
    expect(await naoLida(nb.id)).toBe(true);
  });

  it("sem sessão: 401 nas quatro rotas", async () => {
    sessao(null);
    expect((await listar(get("/api/painel/notificacoes"))).status).toBe(401);
    expect((await contar()).status).toBe(401);
    expect((await lerTodas()).status).toBe(401);
    expect((await ler("x")).status).toBe(401);
  });
});

describe("acesso ao Space", () => {
  it("notificação de um Space que o usuário NÃO acessa: invisível, não conta e dá 404 ao marcar", async () => {
    const b = await usuario({ tenantId: TB, spaces: [OUTRO_SPACE] });
    const n = await notificar({ userId: b.id, tenantId: TB, space: SPACE });
    sessao(b, TB);

    const lista = await (await listar(get("/api/painel/notificacoes"))).json();
    expect(lista.notifications).toEqual([]);
    expect(await (await contar()).json()).toEqual({ count: 0 });
    expect((await ler(n.id)).status).toBe(404);
    expect((await (await lerTodas()).json()).count).toBe(0);
    expect(await naoLida(n.id)).toBe(true);
  });

  it("perder o acesso ao Space DEPOIS de a notificação existir a esconde", async () => {
    const b = await usuario({ tenantId: TB, spaces: [SPACE] });
    const n = await notificar({ userId: b.id, tenantId: TB, space: SPACE });
    sessao(b, TB);
    expect((await ler(n.id)).status).toBe(200);

    // Outra notificação, e agora o acesso ao Space é retirado.
    const n2 = await notificar({ userId: b.id, tenantId: TB, space: SPACE });
    sessao({ id: b.id, role: "colaborador", spaces: [OUTRO_SPACE] }, TB);

    expect((await ler(n2.id)).status).toBe(404);
    expect(await naoLida(n2.id)).toBe(true);
  });

  it("administrador acessa todos os Spaces — e continua preso ao próprio tenant", async () => {
    const adminB = await usuario({ tenantId: TB, role: "admin", spaces: [] });
    const doSolar = await notificar({
      userId: adminB.id,
      tenantId: TB,
      space: OUTRO_SPACE,
    });
    const doTenantA = await notificar({ userId: adminB.id, tenantId: TA });
    sessao(adminB, TB);

    const ids = (
      await (await listar(get("/api/painel/notificacoes"))).json()
    ).notifications.map((x: { id: string }) => x.id);

    expect(ids).toContain(doSolar.id);
    expect(ids).not.toContain(doTenantA.id);
  });
});

describe("usuário legado — a regressão que a correção NÃO pode causar", () => {
  it("sem nenhum vínculo, continua vendo as notificações do tenant padrão", async () => {
    // O monitor de atividade grava no tenant padrão para usuários que nunca
    // tiveram `TenantMembership`. Exigir vínculo os deixaria mudos.
    const legado = await usuario({});
    const n = await notificar({ userId: legado.id, tenantId: PADRAO });
    sessao(legado);

    const lista = await (await listar(get("/api/painel/notificacoes"))).json();
    expect(lista.notifications.map((x: { id: string }) => x.id)).toEqual([
      n.id,
    ]);
    expect(await (await contar()).json()).toEqual({ count: 1 });
    expect((await ler(n.id)).status).toBe(200);
  });

  it("o legado também funciona com a claim do tenant padrão no token", async () => {
    const legado = await usuario({});
    await notificar({ userId: legado.id, tenantId: PADRAO });
    sessao(legado, PADRAO);

    expect(await (await contar()).json()).toEqual({ count: 1 });
  });

  it("o legado NÃO vê notificação de outro tenant, mesmo endereçada a ele", async () => {
    const legado = await usuario({});
    const emB = await notificar({ userId: legado.id, tenantId: TB });
    sessao(legado);

    expect(await (await contar()).json()).toEqual({ count: 0 });
    expect((await ler(emB.id)).status).toBe(404);
  });

  it("o legado não consegue afirmar um tenant real que não é dele", async () => {
    const legado = await usuario({});
    sessao(legado, TB);

    expect((await contar()).status).toBe(403);
  });

  it("membro de OUTRO tenant com a claim do padrão (token velho): 403 — não é legado", async () => {
    const a = await usuario({ tenantId: TA });
    await notificar({ userId: a.id, tenantId: PADRAO });
    sessao(a, PADRAO);

    expect((await contar()).status).toBe(403);
  });

  it("quem teve o vínculo REVOGADO não vira 'legado' e recupera o acesso", async () => {
    const revogado = await usuario({ tenantId: TA, membershipActive: false });
    await notificar({ userId: revogado.id, tenantId: PADRAO });
    sessao(revogado, PADRAO);

    expect((await contar()).status).toBe(403);
  });
});
