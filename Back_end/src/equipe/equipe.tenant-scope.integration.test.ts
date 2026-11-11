/**
 * Equipe (Feature-017.3d) — contrato Nest real: lista por vínculo, membros da
 * organização geridos pelo titular, assentos (`users`, D35) em `enforce`.
 *
 *   npx vitest run Back_end/src/equipe/equipe.tenant-scope.integration.test.ts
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
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { resolveEffectiveRights } from "@backend/lib/saas-catalog/resolve";
import { AppModule } from "../app.module";

const SEGREDO = "segredo-equipe-tenant-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
const modoOriginal = process.env.SAAS_ENTITLEMENTS_MODE;
const AGENCIA = "leadforge";
const BASE = "/api/painel/equipe";
const RUN = `eq${Date.now()}`;

let app: INestApplication;
const userIds: string[] = [];
const tenantIds: string[] = [];
let assentos = 3;

beforeEach(() => {
  assentos = 3;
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

async function pessoa(
  rotulo: string,
  tenantId: string,
  role: string,
  extra: { spaces?: string[] } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@${RUN}-${rotulo}.test`,
      password: "x",
      name: `${RUN} ${rotulo}`,
      role: "colaborador",
      kind: "HUMAN",
      spaces: extra.spaces ?? ["marketing"],
    },
  });
  userIds.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId, userId: user.id, role, active: true },
  });
  return { id: user.id, cookie: await cookie(user.id) };
}

const http = () => request(app.getHttpServer());
const novo = (n: string) => ({
  name: `${RUN} ${n}`,
  email: `${randomUUID()}@novo-${RUN}.test`,
  password: "senha-forte-123",
});

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
}, 120_000);

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
  const criados = await prisma.user.findMany({
    where: { email: { endsWith: `@novo-${RUN}.test` } },
    select: { id: true },
  });
  const todos = [...userIds, ...criados.map((u) => u.id)];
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

const nomes = async (c: string) =>
  (
    (await http().get(BASE).set("Cookie", c).expect(200)).body.team as {
      id: string;
    }[]
  ).map((u) => u.id);

describe("equipe × tenant (017.3d)", () => {
  it("a lista de responsáveis é só do tenant: A não vê B, e a agência não vê ninguém de SaaS", async () => {
    const ta = await tenant("a");
    const tb = await tenant("b");
    const a = await pessoa("titular-a", ta, "owner");
    const m = await pessoa("membro-a", ta, "member");
    const b = await pessoa("titular-b", tb, "owner");
    const ag = await pessoa("agencia", AGENCIA, "member");

    const deA = await nomes(a.cookie);
    expect(deA).toEqual(expect.arrayContaining([a.id, m.id]));
    expect(deA).not.toContain(b.id);
    expect(deA).not.toContain(ag.id);
    // Correção do vazamento: a agência não lista membros de organizações SaaS.
    const daAgencia = await nomes(ag.cookie);
    expect(daAgencia).toContain(ag.id);
    expect(daAgencia).not.toContain(a.id);
    expect(daAgencia).not.toContain(b.id);
  });

  it("só o titular gere membros: membro comum e agência recebem 403", async () => {
    const ta = await tenant("c");
    const a = await pessoa("titular-c", ta, "owner");
    const m = await pessoa("membro-c", ta, "member");
    const ag = await pessoa("agencia-c", AGENCIA, "member");
    const lista = await http()
      .get(`${BASE}/membros`)
      .set("Cookie", a.cookie)
      .expect(200);
    const ids = (lista.body.members as { id: string; owner: boolean }[]).map(
      (x) => x.id,
    );
    expect(ids).toEqual(expect.arrayContaining([a.id, m.id]));
    expect(JSON.stringify(lista.body)).not.toMatch(/password|keyHash/);

    for (const c of [m.cookie, ag.cookie]) {
      expect(
        (await http().get(`${BASE}/membros`).set("Cookie", c)).status,
      ).toBe(403);
      expect(
        (await http().post(`${BASE}/membros`).set("Cookie", c).send(novo("x")))
          .status,
      ).toBe(403);
    }
  });

  it("o titular cria membro: colaborador humano, só no espaço do SaaS, vínculo member", async () => {
    const ta = await tenant("d");
    const a = await pessoa("titular-d", ta, "owner");
    const corpo = novo("membro novo");
    const res = await http()
      .post(`${BASE}/membros`)
      .set("Cookie", a.cookie)
      .send(corpo)
      .expect(201);
    const u = await prisma.user.findUniqueOrThrow({
      where: { id: res.body.member.id },
      include: { tenantMemberships: true },
    });
    expect(u.role).toBe("colaborador");
    expect(u.kind).toBe("HUMAN");
    expect(u.spaces).toEqual(["marketing"]);
    expect(u.tenantMemberships).toEqual([
      expect.objectContaining({ tenantId: ta, role: "member", active: true }),
    ]);
    expect(u.password).not.toBe(corpo.password);

    // E-mail repetido: 409, nada novo.
    expect(
      (
        await http()
          .post(`${BASE}/membros`)
          .set("Cookie", a.cookie)
          .send({ ...corpo, name: `${RUN} dup` })
      ).status,
    ).toBe(409);
  });

  it("corpo estrito: papel admin, IA, tenant e espaços vindos do cliente são 400", async () => {
    const ta = await tenant("e");
    const a = await pessoa("titular-e", ta, "owner");
    for (const extra of [
      { role: "admin" },
      { kind: "AI" },
      { tenantId: AGENCIA },
      { spaces: ["solar"] },
    ]) {
      const r = await http()
        .post(`${BASE}/membros`)
        .set("Cookie", a.cookie)
        .send({ ...novo("x"), ...extra });
      expect(r.status, JSON.stringify(extra)).toBe(400);
    }
  });

  it("enforce: no teto de assentos o titular não cria (409); o titular conta assento (D35)", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    const ta = await tenant("f");
    const a = await pessoa("titular-f", ta, "owner");
    assentos = 1; // Free: só o titular
    const r = await http()
      .post(`${BASE}/membros`)
      .set("Cookie", a.cookie)
      .send(novo("sem vaga"));
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("PLAN_LIMIT");
    assentos = 2;
    await http()
      .post(`${BASE}/membros`)
      .set("Cookie", a.cookie)
      .send(novo("com vaga"))
      .expect(201);
  });

  it("enforce: 6 criações simultâneas com 2 vagas deixam passar só duas (D35, pool de 3)", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    const ta = await tenant("g");
    const a = await pessoa("titular-g", ta, "owner");
    assentos = 3; // titular + 2 vagas
    const respostas = await Promise.all(
      ["g1", "g2", "g3", "g4", "g5", "g6"].map((n) =>
        http().post(`${BASE}/membros`).set("Cookie", a.cookie).send(novo(n)),
      ),
    );
    expect(respostas.filter((r) => r.status === 201)).toHaveLength(2);
    const recusadas = respostas.filter((r) => r.status === 409);
    expect(recusadas).toHaveLength(4);
    for (const r of recusadas) expect(r.body.code).toBe("PLAN_LIMIT");
  });

  it("desligar não apaga; religar no teto é 409; titular não se desliga; B não alcança A", async () => {
    process.env.SAAS_ENTITLEMENTS_MODE = "enforce";
    const ta = await tenant("g");
    const tb = await tenant("h");
    const a = await pessoa("titular-g", ta, "owner");
    const m = await pessoa("membro-g", ta, "member");
    const b = await pessoa("titular-h", tb, "owner");
    assentos = 2;

    await http()
      .patch(`${BASE}/membros/${m.id}`)
      .set("Cookie", a.cookie)
      .send({ active: false })
      .expect(200);
    const desligado = await prisma.user.findUniqueOrThrow({
      where: { id: m.id },
    });
    expect(desligado.active).toBe(false);
    expect(
      await prisma.tenantMembership.count({
        where: { userId: m.id, tenantId: ta },
      }),
    ).toBe(1);

    // Com o assento liberado, entra outro; religar o primeiro estoura o teto.
    await http()
      .post(`${BASE}/membros`)
      .set("Cookie", a.cookie)
      .send(novo("substituto"))
      .expect(201);
    const religar = await http()
      .patch(`${BASE}/membros/${m.id}`)
      .set("Cookie", a.cookie)
      .send({ active: true });
    expect(religar.status).toBe(409);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).active,
    ).toBe(false);

    expect(
      (
        await http()
          .patch(`${BASE}/membros/${a.id}`)
          .set("Cookie", a.cookie)
          .send({ active: false })
      ).status,
    ).toBe(400);
    expect(
      (
        await http()
          .patch(`${BASE}/membros/${m.id}`)
          .set("Cookie", b.cookie)
          .send({ active: true })
      ).status,
    ).toBe(404);
  });
});
