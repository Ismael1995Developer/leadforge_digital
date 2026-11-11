/**
 * Funis e etapas liberados a tenant SaaS (Feature-017.3c-1) — contrato Nest
 * real, titular × membro × outro tenant × agência.
 *
 *   npx vitest run Back_end/src/crm/crm-pipelines.tenant-scope.integration.test.ts
 */
import "reflect-metadata";
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado dentro do backend NestJS");
  }),
}));

import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import { AppModule } from "../app.module";

const SEGREDO = "segredo-funis-tenant-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
const AGENCIA = "leadforge";
const BASE = "/api/painel/crm";
const RUN = `fn${Date.now()}`;

let app: INestApplication;
const userIds: string[] = [];
const tenantIds: string[] = [];
let TA = "";
let TB = "";
let titularA = "";
let membroA = "";
let titularB = "";
let donoAgencia = "";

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
      name: `Pessoa ${rotulo}`,
      role: "colaborador",
      kind: "HUMAN",
      spaces: ["marketing"],
    },
  });
  userIds.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId, userId: user.id, role, active: true },
  });
  return cookie(user.id);
}

const http = () => request(app.getHttpServer());
const funil = (nome: string) => ({ name: `${RUN} ${nome}` });

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
  TA = await tenant("a");
  TB = await tenant("b");
  titularA = await pessoa("titular-a", TA, "owner");
  membroA = await pessoa("membro-a", TA, "member");
  titularB = await pessoa("titular-b", TB, "owner");
  donoAgencia = await pessoa("dono-agencia", AGENCIA, "owner");
}, 120_000);

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
  await prisma.pipeline.deleteMany({ where: { name: { startsWith: RUN } } });
  await prisma.pipeline.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.commercialFlowEvent.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
}, 60_000);

describe("funis × tenant SaaS (017.3c-1)", () => {
  it("o titular cria no próprio tenant; B e a agência não o veem", async () => {
    const res = await http()
      .post(`${BASE}/pipelines`)
      .set("Cookie", titularA)
      .send(funil("vendas A"))
      .expect(201);
    const id = res.body.pipeline.id as string;
    const gravado = await prisma.pipeline.findUniqueOrThrow({ where: { id } });
    expect(gravado.tenantId).toBe(TA);
    expect(gravado.space).toBe("marketing");

    const ids = async (c: string) =>
      (
        (await http().get(`${BASE}/pipelines`).set("Cookie", c).expect(200))
          .body.pipelines as { id: string }[]
      ).map((p) => p.id);
    expect(await ids(titularA)).toContain(id);
    expect(await ids(membroA)).toContain(id);
    expect(await ids(titularB)).not.toContain(id);
    expect(await ids(donoAgencia)).not.toContain(id);
  });

  it("membro comum só lê: criar funil, etapa, editar e apagar dão 403", async () => {
    const criado = await http()
      .post(`${BASE}/pipelines`)
      .set("Cookie", titularA)
      .send(funil("só leitura"))
      .expect(201);
    const id = criado.body.pipeline.id as string;
    const etapa = criado.body.pipeline.stages[0].id as string;

    expect(
      (
        await http()
          .post(`${BASE}/pipelines`)
          .set("Cookie", membroA)
          .send(funil("x"))
      ).status,
    ).toBe(403);
    expect(
      (
        await http()
          .post(`${BASE}/pipelines/${id}/etapas`)
          .set("Cookie", membroA)
          .send({ name: "Nova", category: "CONTACTED" })
      ).status,
    ).toBe(403);
    expect(
      (
        await http()
          .patch(`${BASE}/pipelines/${id}`)
          .set("Cookie", membroA)
          .send({ name: `${RUN} renomeado` })
      ).status,
    ).toBe(403);
    expect(
      (await http().delete(`${BASE}/etapas/${etapa}`).set("Cookie", membroA))
        .status,
    ).toBe(403);
    expect(
      (await http().get(`${BASE}/pipelines/${id}`).set("Cookie", membroA))
        .status,
    ).toBe(200);
  });

  it("IDOR: o titular de B não lê nem altera o funil e as etapas de A (404)", async () => {
    const criado = await http()
      .post(`${BASE}/pipelines`)
      .set("Cookie", titularA)
      .send(funil("alvo"))
      .expect(201);
    const id = criado.body.pipeline.id as string;
    const etapas = (criado.body.pipeline.stages as { id: string }[]).map(
      (s) => s.id,
    );

    expect(
      (await http().get(`${BASE}/pipelines/${id}`).set("Cookie", titularB))
        .status,
    ).toBe(404);
    expect(
      (
        await http()
          .patch(`${BASE}/pipelines/${id}`)
          .set("Cookie", titularB)
          .send({ name: `${RUN} invadido` })
      ).status,
    ).toBe(404);
    expect(
      (
        await http()
          .post(`${BASE}/pipelines/${id}/etapas`)
          .set("Cookie", titularB)
          .send({ name: "Invasora", category: "CONTACTED" })
      ).status,
    ).toBe(404);
    expect(
      (
        await http()
          .patch(`${BASE}/pipelines/${id}/etapas/reordenar`)
          .set("Cookie", titularB)
          .send({ stageIds: [...etapas].reverse() })
      ).status,
    ).toBe(404);
    expect(
      (
        await http()
          .patch(`${BASE}/etapas/${etapas[0]}`)
          .set("Cookie", titularB)
          .send({ name: "Invadida" })
      ).status,
    ).toBe(404);
    expect(
      (
        await http()
          .delete(`${BASE}/etapas/${etapas[1]}`)
          .set("Cookie", titularB)
      ).status,
    ).toBe(404);
    // A agência também não alcança o funil de um tenant SaaS pelo id.
    expect(
      (await http().get(`${BASE}/pipelines/${id}`).set("Cookie", donoAgencia))
        .status,
    ).toBe(404);

    const depois = await prisma.pipeline.findUniqueOrThrow({
      where: { id },
      include: { stages: { orderBy: { order: "asc" } } },
    });
    expect(depois.name).toBe(`${RUN} alvo`);
    expect(depois.stages.map((s) => s.id)).toEqual(etapas);
    expect(depois.stages.every((s) => s.active)).toBe(true);
  });

  it("a agência segue igual: o dono cria funil no tenant da agência", async () => {
    const res = await http()
      .post(`${BASE}/pipelines`)
      .set("Cookie", donoAgencia)
      .send(funil("da agencia"))
      .expect(201);
    const gravado = await prisma.pipeline.findUniqueOrThrow({
      where: { id: res.body.pipeline.id },
    });
    expect(gravado.tenantId).toBe(AGENCIA);
  });
});
