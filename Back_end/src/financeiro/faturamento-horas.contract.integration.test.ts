/**
 * Contrato da lista de fechamentos por horas, com sessão real.
 *
 * O `FinanceiroController` (prefixo `api/painel/financeiro`) tem `GET :id`,
 * que casa com `/financeiro/faturamento-horas`. A lista de fechamentos tem de
 * chegar ao `FaturamentoHorasController`: com os controllers na ordem errada
 * ela respondia 404 "Lançamento não encontrado" e a tela mostrava "Nenhum
 * fechamento" com rascunho existente.
 *
 *   npx vitest run Back_end/src/financeiro/faturamento-horas.contract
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
import { installAgencyTenant } from "../../../test/agency-tenant";

const SEGREDO = "segredo-contrato-faturamento-somente-local";
const SPACE = "myfamily";
const TENANT = `fh-contrato-${randomUUID().slice(0, 8)}`;
installAgencyTenant(TENANT);
const FINANCEIRO = "/api/painel/financeiro";
const FATURAMENTO = `${FINANCEIRO}/faturamento-horas`;
let app: INestApplication;
let cookie = "";
let userId = "";
const segredoOriginal = process.env.AUTH_SECRET;

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();

  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-faturamento.test`,
      password: "x",
      name: "Admin Faturamento",
      role: "admin",
      kind: "HUMAN",
      spaces: [SPACE],
    },
  });
  userId = user.id;
  await prisma.tenantMembership.create({
    data: { tenantId: TENANT, userId, role: "member", active: true },
  });
  const valor = await encode({
    token: { id: userId },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  cookie = `authjs.session-token=${valor}; lf_space=${SPACE}`;
});

afterAll(async () => {
  const where = { tenantId: TENANT };
  await prisma.billingRun.deleteMany({ where });
  await prisma.client.deleteMany({ where });
  await prisma.userActivityEvent.deleteMany({ where });
  await prisma.tenantMembership.deleteMany({ where });
  if (userId) await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
});

describe("Nest faturamento-horas — lista de fechamentos", () => {
  it("GET da coleção responde 200 com o rascunho do espaço (não 404 de lançamento)", async () => {
    const client = await prisma.client.create({
      data: { tenantId: TENANT, space: SPACE, companyName: "Cliente Horas" },
    });
    const run = await prisma.billingRun.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId: client.id,
        periodStartDate: "2026-09-30",
        periodEndDate: "2026-10-30",
        timezone: "America/Sao_Paulo",
        periodStart: new Date("2026-09-30T03:00:00Z"),
        periodEnd: new Date("2026-10-31T03:00:00Z"),
      },
    });

    const res = await request(app.getHttpServer())
      .get(FATURAMENTO)
      .set("Cookie", cookie);

    expect({ status: res.status, body: res.body }).toMatchObject({
      status: 200,
      body: {
        runs: [
          {
            id: run.id,
            clientName: "Cliente Horas",
            status: "DRAFT",
            periodStartDate: "2026-09-30",
            periodEndDate: "2026-10-30",
          },
        ],
      },
    });
  });

  it("GET :id de lançamento continua no controller do financeiro", async () => {
    const res = await request(app.getHttpServer())
      .get(`${FINANCEIRO}/inexistente`)
      .set("Cookie", cookie);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Lançamento não encontrado");
  });
});
