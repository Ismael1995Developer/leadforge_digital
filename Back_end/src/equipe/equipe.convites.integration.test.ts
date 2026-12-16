/**
 * Convite de membro (Feature-021.1) — contrato Nest real + aceite público:
 * papéis, assento só ao aceitar (`enforce`), uso único, A × B.
 *
 *   npx vitest run Back_end/src/equipe/equipe.convites.integration.test.ts
 */
import "reflect-metadata";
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
import "../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado dentro do backend NestJS");
  }),
}));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));
vi.mock("@backend/lib/saas-catalog/repository", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@backend/lib/saas-catalog/repository")
  >()),
  loadEffectiveRights: vi.fn(),
}));

import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { resolveEffectiveRights } from "@backend/lib/saas-catalog/resolve";
import {
  acceptMemberInvite,
  previewMemberInvite,
} from "@backend/lib/saas-team/invite";
import { AppModule } from "../app.module";

const SEGREDO = "segredo-convites-equipe-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
const modoOriginal = process.env.SAAS_ENTITLEMENTS_MODE;
const origemOriginal = process.env.NEXT_PUBLIC_BASE_URL;
const BASE = "/api/painel/equipe";
const RUN = `cv${Date.now()}`;
const SENHA = "senha-forte-123";
/** Feature-049: maioridade conferida na borda (nascida em 1990). */
const ADULTO = { birthDate: { year: 1990, month: 5, day: 7 } };

let app: INestApplication;
const userIds: string[] = [];
const tenantIds: string[] = [];
let assentos = 10;

beforeEach(() => {
  assentos = 10;
  vi.mocked(loadEffectiveRights).mockImplementation(
    async (_db, scope, productKey, opts) =>
      resolveEffectiveRights({
        organizationId: scope.organizationId,
        productKey,
        offer: {
          id: "oferta-de-teste",
          productKey,
          limitsApproved: true,
          packages: {
            free: [
              {
                key: "flow.crm",
                features: ["deal"],
                write: true,
                limits: { users: assentos },
              },
            ],
            plus: [],
            premium: [],
          },
          promotion: null,
        },
        promotion: null,
        paidPackage: null,
        addons: [],
        usage: {},
        now: opts.now,
      }),
  );
});

afterEach(() => {
  if (modoOriginal === undefined) delete process.env.SAAS_ENTITLEMENTS_MODE;
  else process.env.SAAS_ENTITLEMENTS_MODE = modoOriginal;
});

async function cookie(userId: string) {
  const valor = await encode({
    token: { id: userId },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return `authjs.session-token=${valor}; lf_space=marketing`;
}

async function tenant(rotulo: string) {
  const id = `${RUN}-${rotulo}-${randomUUID().slice(0, 6)}`;
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  tenantIds.push(id);
  await prisma.saasOrganization.create({
    data: { name: `org ${id}`, tenantId: id },
  });
  return id;
}

async function pessoa(rotulo: string, tenantId: string, role: string) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}-${rotulo}.test`,
      password: "x",
      name: `${RUN} ${rotulo}`,
      role: "colaborador",
      kind: "HUMAN",
      spaces: ["marketing"],
    },
  });
  userIds.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId, userId: user.id, role, active: true },
  });
  return { id: user.id, cookie: await cookie(user.id) };
}

const http = () => request(app.getHttpServer());
const emailNovo = () => `${randomUUID()}@novo-${RUN}.test`;
const convidar = (c: string, email: string, role = "member") =>
  http().post(`${BASE}/convites`).set("Cookie", c).send({ email, role });

/** O token só existe no e-mail: lê o link da última mensagem enviada. */
function ultimoToken(): string {
  const calls = vi.mocked(sendEmail).mock.calls;
  const html = String(calls[calls.length - 1]?.[0]?.html ?? "");
  const m = /token=([^"&]+)/.exec(html);
  if (!m) throw new Error("link do convite não encontrado no e-mail");
  return decodeURIComponent(m[1]);
}

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  // O link do e-mail só nasce com uma origem configurada (o CI não tem .env).
  process.env.NEXT_PUBLIC_BASE_URL = "https://flow.convites.test";
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
}, 120_000);

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
  if (origemOriginal === undefined) delete process.env.NEXT_PUBLIC_BASE_URL;
  else process.env.NEXT_PUBLIC_BASE_URL = origemOriginal;
  const criados = await prisma.user.findMany({
    where: { email: { endsWith: `@novo-${RUN}.test` } },
    select: { id: true },
  });
  const todos = [...userIds, ...criados.map((u) => u.id)];
  await prisma.saasMemberInvite.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: todos } },
  });
  await prisma.user.deleteMany({ where: { id: { in: todos } } });
  await prisma.commercialFlowEvent.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
}, 60_000);

describe("convites da equipe (021.1)", () => {
  it("titular convida; o banco guarda só o hash; reenvio deixa um convite aberto", async () => {
    const t = await tenant("a");
    const dono = await pessoa("dono", t, "owner");
    const email = emailNovo().toUpperCase();
    const r1 = await convidar(dono.cookie, email).expect(201);
    expect(r1.body.invite.email).toBe(email.toLowerCase());
    const token = ultimoToken();
    const row = await prisma.saasMemberInvite.findUniqueOrThrow({
      where: { id: r1.body.invite.id },
    });
    expect(row.tokenHash).not.toContain(token);

    await convidar(dono.cookie, email).expect(201);
    const abertos = await http()
      .get(`${BASE}/convites`)
      .set("Cookie", dono.cookie)
      .expect(200);
    expect(abertos.body.invites).toHaveLength(1);
    // O token antigo morreu.
    await expect(previewMemberInvite(token)).rejects.toThrow();
  });

  it("administrador só convida membro; membro não convida; e-mail já cadastrado é 409", async () => {
    const t = await tenant("b");
    const dono = await pessoa("dono", t, "owner");
    const adm = await pessoa("adm", t, "manager");
    const mem = await pessoa("mem", t, "member");
    await convidar(adm.cookie, emailNovo()).expect(201);
    await convidar(adm.cookie, emailNovo(), "manager").expect(403);
    await convidar(mem.cookie, emailNovo()).expect(403);
    await convidar(dono.cookie, emailNovo(), "manager").expect(201);
    const existente = await prisma.user.findUniqueOrThrow({
      where: { id: mem.id },
    });
    await convidar(dono.cookie, existente.email).expect(409);
  });

  it("A × B: outro tenant não lista nem revoga o convite", async () => {
    const ta = await tenant("c1");
    const tb = await tenant("c2");
    const a = await pessoa("a", ta, "owner");
    const b = await pessoa("b", tb, "owner");
    const r = await convidar(a.cookie, emailNovo()).expect(201);
    const deB = await http()
      .get(`${BASE}/convites`)
      .set("Cookie", b.cookie)
      .expect(200);
    expect(deB.body.invites).toHaveLength(0);
    await http()
      .delete(`${BASE}/convites/${r.body.invite.id}`)
      .set("Cookie", b.cookie)
      .expect(400);
    const row = await prisma.saasMemberInvite.findUniqueOrThrow({
      where: { id: r.body.invite.id },
    });
    expect(row.revokedAt).toBeNull();
  });

  it("aceite cria conta com o papel do convite; uso único; revogado não vale", async () => {
    const t = await tenant("d");
    const dono = await pessoa("dono", t, "owner");
    const r = await convidar(dono.cookie, emailNovo(), "manager").expect(201);
    const token = ultimoToken();
    await acceptMemberInvite({
      token,
      name: "Nova Pessoa",
      password: SENHA,
      adult: ADULTO,
    });
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: r.body.invite.email },
      include: { tenantMemberships: true },
    });
    expect(user.tenantMemberships[0]).toMatchObject({
      tenantId: t,
      role: "manager",
    });
    expect(user.emailVerifiedAt).not.toBeNull();
    // Feature-049: data de nascimento e declaração gravadas no aceite.
    expect(user.birthDate?.toISOString()).toBe("1990-05-07T00:00:00.000Z");
    expect(user.adultDeclaredAt).toBeInstanceOf(Date);
    expect(user.adultDeclarationVersion).not.toBeNull();
    await expect(
      acceptMemberInvite({
        token,
        name: "Outra Pessoa",
        password: SENHA,
        adult: ADULTO,
      }),
    ).rejects.toThrow();

    const r2 = await convidar(dono.cookie, emailNovo()).expect(201);
    const t2 = ultimoToken();
    await http()
      .delete(`${BASE}/convites/${r2.body.invite.id}`)
      .set("Cookie", dono.cookie)
      .expect(200);
    await expect(
      acceptMemberInvite({
        token: t2,
        name: "Xis Ypsilon",
        password: SENHA,
        adult: ADULTO,
      }),
    ).rejects.toThrow();
  });

  it("menor de 18 não aceita convite: nada é gravado e o convite segue aberto (Feature-049)", async () => {
    const t = await tenant("m");
    const dono = await pessoa("dono", t, "owner");
    const r = await convidar(dono.cookie, emailNovo()).expect(201);
    const token = ultimoToken();
    await expect(
      acceptMemberInvite({
        token,
        name: "Pessoa Jovem",
        password: SENHA,
        adult: { birthDate: { year: 2015, month: 1, day: 1 } },
      }),
    ).rejects.toThrow(/18 anos ou mais/);
    expect(
      await prisma.user.findUnique({ where: { email: r.body.invite.email } }),
    ).toBeNull();
    const aberto = await prisma.saasMemberInvite.findUniqueOrThrow({
      where: { id: r.body.invite.id },
    });
    expect(aberto.acceptedAt).toBeNull();
  });

  it("Feature-074: sem data, organização que não é só LegisPro recusa e nada é gravado", async () => {
    const t = await tenant("sd");
    const dono = await pessoa("dono", t, "owner");
    const r = await convidar(dono.cookie, emailNovo()).expect(201);
    const token = ultimoToken();
    expect((await previewMemberInvite(token)).birthDate).toBe("required");
    await expect(
      acceptMemberInvite({
        token,
        name: "Sem Data",
        password: SENHA,
        adult: { birthDate: null },
      }),
    ).rejects.toThrow(/data de nascimento/);
    expect(
      await prisma.user.findUnique({ where: { email: r.body.invite.email } }),
    ).toBeNull();
  });

  it("assento só é consumido ao aceitar: convite pendente não ocupa vaga; lotado barra o aceite", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    assentos = 2;
    const t = await tenant("e");
    const dono = await pessoa("dono", t, "owner");
    await convidar(dono.cookie, emailNovo()).expect(201);
    const t1 = ultimoToken();
    const r2 = await convidar(dono.cookie, emailNovo()).expect(201);
    const t2 = ultimoToken();
    await acceptMemberInvite({
      token: t1,
      name: "Um Dois",
      password: SENHA,
      adult: ADULTO,
    });
    await expect(
      acceptMemberInvite({
        token: t2,
        name: "Tres Quatro",
        password: SENHA,
        adult: ADULTO,
      }),
    ).rejects.toThrow();
    // O convite barrado segue aberto (a transação desfez o uso).
    const aberto = await prisma.saasMemberInvite.findUniqueOrThrow({
      where: { id: r2.body.invite.id },
    });
    expect(aberto.acceptedAt).toBeNull();
  });

  it("aceites simultâneos do mesmo convite: só um vence", async () => {
    const t = await tenant("f");
    const dono = await pessoa("dono", t, "owner");
    const r = await convidar(dono.cookie, emailNovo()).expect(201);
    const token = ultimoToken();
    const res = await Promise.allSettled([
      acceptMemberInvite({
        token,
        name: "Aa Bb",
        password: SENHA,
        adult: ADULTO,
      }),
      acceptMemberInvite({
        token,
        name: "Cc Dd",
        password: SENHA,
        adult: ADULTO,
      }),
    ]);
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const n = await prisma.user.count({
      where: { email: r.body.invite.email },
    });
    expect(n).toBe(1);
  });

  it("administrador não desliga titular nem outro administrador; desliga membro", async () => {
    const t = await tenant("g");
    const dono = await pessoa("dono", t, "owner");
    const adm = await pessoa("adm", t, "manager");
    const adm2 = await pessoa("adm2", t, "manager");
    const mem = await pessoa("mem", t, "member");
    const alvo = (id: string) => `${BASE}/membros/${id}`;
    const desligar = (id: string, c: string) =>
      http().patch(alvo(id)).set("Cookie", c).send({ active: false });
    await desligar(dono.id, adm.cookie).expect(400);
    await desligar(adm2.id, adm.cookie).expect(400);
    await desligar(mem.id, adm.cookie).expect(200);
    await desligar(adm2.id, dono.cookie).expect(200);
  });
});
