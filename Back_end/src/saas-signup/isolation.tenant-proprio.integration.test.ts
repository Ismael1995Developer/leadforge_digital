/**
 * Bug-021 (validação final da 017.0) — a fronteira da futura 017.2.
 *
 * Depois que a organização SaaS ganhar `Tenant` e `TenantMembership`, o guard
 * do cadastro (`assertNotSignupAccount`) deixa de bloquear a conta, de
 * propósito: sem isso ela não opera o próprio tenant. Este arquivo prova o que
 * já é seguro nesse cenário (rotas que usam o tenant do contexto) e registra,
 * com `it.fails`, o que NÃO é: rota de tenant fixo (`leadforge`).
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/saas-signup/isolation.tenant-proprio.integration.test.ts --maxWorkers=1
 */

import "reflect-metadata";
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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
import { registerPublicSignup } from "@backend/lib/saas-signup/repository";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
import { AppModule } from "../app.module";

requireTestDatabaseUrl();

const SEGREDO = "segredo-tenant-proprio-somente-local";
const segredoOriginal = process.env.AUTH_SECRET;
let app: INestApplication;

const userIds: string[] = [];
const tenantIds: string[] = [];
const dealIds: string[] = [];

async function cookie(userId: string) {
  const valor = await encode({
    token: { id: userId },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return `authjs.session-token=${valor}`;
}

/** Conta do cadastro já provisionada: tenant próprio + vínculo ativo (017.2). */
async function contaComTenantProprio(rotulo: string) {
  const registered = await registerPublicSignup({
    organizationName: `Org ${rotulo}`,
    email: `${randomUUID()}@proprio-${rotulo}.test`,
    password: "senha-longa",
  });
  if (registered.outcome !== "created") throw new Error("cadastro falhou");
  userIds.push(registered.userId);
  const tenantId = `iso-${rotulo}-${randomUUID().slice(0, 8)}`;
  tenantIds.push(tenantId);
  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, name: tenantId },
  });
  await prisma.tenantMembership.create({
    data: { tenantId, userId: registered.userId, role: "owner", active: true },
  });
  return { userId: registered.userId, tenantId };
}

async function negocio(tenantId: string, title: string) {
  const deal = await prisma.deal.create({
    data: { tenantId, space: "marketing", title },
  });
  dealIds.push(deal.id);
  return deal;
}

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
});

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.saasSignupDraft.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("conta SaaS com tenant próprio (cenário da 017.2)", () => {
  it("lê o próprio negócio, mas não o da agência nem o de outra organização", async () => {
    const a = await contaComTenantProprio("a");
    const b = await contaComTenantProprio("b");
    const meu = await negocio(a.tenantId, "meu-negocio");
    const alheio = await negocio(b.tenantId, "negocio-da-org-b");
    const agencia = await negocio("leadforge", `agencia-${randomUUID()}`);
    const c = await cookie(a.userId);

    const ok = await request(app.getHttpServer())
      .get(`/api/painel/crm/${meu.id}`)
      .set("Cookie", c);
    expect(ok.status).toBe(200);

    for (const id of [alheio.id, agencia.id]) {
      // Id, tenant e espaço enviados pelo cliente não mudam o escopo do servidor.
      const res = await request(app.getHttpServer())
        .get(`/api/painel/crm/${id}?tenantId=${b.tenantId}&space=marketing`)
        .set("Cookie", `${c}; lf_space=marketing`)
        .set("X-Tenant-Id", b.tenantId);
      expect(res.status, id).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain("negocio-da-org-b");
      expect(JSON.stringify(res.body)).not.toContain("agencia-");
    }
  });

  it("não altera nem exclui negócio de outra organização (IDOR de escrita)", async () => {
    const a = await contaComTenantProprio("c");
    const b = await contaComTenantProprio("d");
    const alheio = await negocio(b.tenantId, "intocavel-org-d");
    const c = await cookie(a.userId);

    const patch = await request(app.getHttpServer())
      .patch(`/api/painel/crm/${alheio.id}`)
      .set("Cookie", c)
      .send({ title: "sequestrado" });
    const del = await request(app.getHttpServer())
      .delete(`/api/painel/crm/${alheio.id}`)
      .set("Cookie", c);
    expect([403, 404]).toContain(patch.status);
    expect([403, 404]).toContain(del.status);

    const depois = await prisma.deal.findUnique({ where: { id: alheio.id } });
    expect(depois?.title).toBe("intocavel-org-d");
    expect(depois?.deletedAt).toBeNull();
  });

  it("não vê notificação gravada no tenant da agência", async () => {
    const a = await contaComTenantProprio("e");
    const marcador = `agencia-notif-${randomUUID()}`;
    await prisma.notification.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        userId: a.userId,
        type: "saas.isolation",
        title: marcador,
        message: marcador,
      },
    });
    const res = await request(app.getHttpServer())
      .get("/api/painel/notificacoes")
      .set("Cookie", await cookie(a.userId));
    expect(JSON.stringify(res.body)).not.toContain(marcador);
  });

  // BLOQUEADOR DA 017.2 (Bug-021): rota de tenant fixo `leadforge` não consulta
  // o tenant do contexto. Com vínculo próprio o guard libera a conta, e ela
  // alcança o espaço `marketing` da agência. Este teste PASSA enquanto o furo
  // existe (`it.fails`); quando a 017.2 fechar, ele fica vermelho — troque
  // `it.fails` por `it`.
  it.fails(
    "rotas de tenant fixo recusam a conta com tenant próprio",
    async () => {
      const a = await contaComTenantProprio("f");
      const c = await cookie(a.userId);
      for (const rota of [
        "/api/painel/acessos",
        "/api/painel/clientes",
        "/api/painel/equipe",
        "/api/painel/projetos",
      ]) {
        const res = await request(app.getHttpServer())
          .get(rota)
          .set("Cookie", c);
        expect(res.status, rota).toBe(403);
      }
    },
  );
});

describe("autorizações específicas preservadas", () => {
  it("Master passa no catálogo SaaS; admin comum e conta do cadastro, não", async () => {
    const master = await prisma.user.create({
      data: {
        email: `${randomUUID()}@master-iso.test`,
        password: "x",
        name: "Master",
        role: "admin",
        isMasterAdmin: true,
        twoFactorEnabled: true,
      },
    });
    const admin = await prisma.user.create({
      data: {
        email: `${randomUUID()}@admin-iso.test`,
        password: "x",
        name: "Admin",
        role: "admin",
      },
    });
    userIds.push(master.id, admin.id);
    const conta = await contaComTenantProprio("g");

    const status = async (id: string) =>
      (
        await request(app.getHttpServer())
          .get("/api/painel/saas/catalogo")
          .set("Cookie", await cookie(id))
      ).status;
    expect(await status(master.id)).toBe(200);
    expect(await status(admin.id)).toBe(403);
    expect(await status(conta.userId)).toBe(403);
  });

  it("colaborador legítimo da agência mantém acesso ao CRM e ao cofre", async () => {
    const colab = await prisma.user.create({
      data: {
        email: `${randomUUID()}@colab-iso.test`,
        password: "x",
        name: "Colaborador",
        role: "colaborador",
        spaces: ["marketing"],
      },
    });
    userIds.push(colab.id);
    await prisma.tenantMembership.create({
      data: { tenantId: "leadforge", userId: colab.id, role: "member" },
    });
    for (const rota of ["/api/painel/crm", "/api/painel/acessos"]) {
      const res = await request(app.getHttpServer())
        .get(rota)
        .set("Cookie", await cookie(colab.id));
      expect(res.status, rota).toBe(200);
    }
  });
});
