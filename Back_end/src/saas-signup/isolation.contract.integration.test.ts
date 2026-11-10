/**
 * A conta do cadastro não lê o tenant da agência.
 * Mora fora de `Back_end/src/lib` porque sobe o Nest de propósito.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/saas-signup/isolation.contract.integration.test.ts --maxWorkers=1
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
import { ForbiddenError } from "@backend/lib/api-errors";
import { runWithRequestContext } from "@backend/lib/auth/request-context";
import { prisma } from "@backend/lib/prisma";
import { registerPublicSignup } from "@backend/lib/saas-signup/repository";
import {
  getActiveSpaceId,
  getAllowedSpaceIds,
} from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
import { AppModule } from "../app.module";

requireTestDatabaseUrl();

const SEGREDO = "segredo-cadastro-free-somente-local";
const ids: string[] = [];
const tenantsCriados: string[] = [];
let app: INestApplication;
const segredoOriginal = process.env.AUTH_SECRET;

function contexto(userId: string) {
  return {
    session: async () => ({
      user: { id: userId, role: "colaborador" as const },
    }),
    header: () => null,
    cookie: () => null,
    setCookie: () => undefined,
  };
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
  if (ids.length === 0) return;
  await prisma.tenantMembership.deleteMany({ where: { userId: { in: ids } } });
  if (tenantsCriados.length > 0) {
    await prisma.tenant.deleteMany({ where: { id: { in: tenantsCriados } } });
  }
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.saasSignupDraft.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

/** Rotas GET registradas no Nest (Express), com parâmetro trocado por "x". */
function listarRotasGet(): string[] {
  const instancia = app.getHttpAdapter().getInstance() as {
    router?: { stack: unknown[] };
    _router?: { stack: unknown[] };
  };
  const pilha = (instancia.router ?? instancia._router)?.stack ?? [];
  const rotas = new Set<string>();
  for (const camada of pilha as Array<{
    route?: { path: string; methods: Record<string, boolean> };
  }>) {
    if (camada.route?.methods?.get) {
      rotas.add(camada.route.path.replace(/:[A-Za-z]+/g, "x"));
    }
  }
  return [...rotas].sort();
}

async function cookieDaConta(userId: string) {
  const valor = await encode({
    token: { id: userId, tenantId: "leadforge" },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return `authjs.session-token=${valor}`;
}

async function criarContaDeCadastro(rotulo: string) {
  const registered = await registerPublicSignup({
    organizationName: `Oficina ${rotulo}`,
    email: `${randomUUID()}@cadastro-${rotulo}.test`,
    password: "senha-longa",
  });
  expect(registered.outcome).toBe("created");
  if (registered.outcome !== "created") throw new Error("cadastro falhou");
  ids.push(registered.userId);
  return registered.userId;
}

describe("isolamento do cadastro Free", () => {
  it("conta com vínculo da agência usa o tenant da agência; sem vínculo, 403 (D38)", async () => {
    const legacy = await prisma.user.create({
      data: {
        email: `${randomUUID()}@legado.test`,
        password: "x",
        name: "Legado",
        role: "colaborador",
      },
    });
    ids.push(legacy.id);
    // D38: sem vínculo não há acesso automático, nem por data de criação.
    await expect(
      runWithRequestContext(contexto(legacy.id), () => getCurrentTenantId()),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await prisma.tenantMembership.create({
      data: { tenantId: "leadforge", userId: legacy.id, active: true },
    });
    const tenantId = await runWithRequestContext(contexto(legacy.id), () =>
      getCurrentTenantId(),
    );
    expect(tenantId).toBe("leadforge");
  });

  it("conta do cadastro recebe 403 e não vê notificação da agência", async () => {
    const email = `${randomUUID()}@cadastro-iso.test`;
    const registered = await registerPublicSignup({
      organizationName: "Oficina Isolada",
      email,
      password: "senha-longa",
    });
    expect(registered.outcome).toBe("created");
    if (registered.outcome !== "created") return;
    ids.push(registered.userId);
    const marker = `agencia-sigilosa-${randomUUID()}`;
    await prisma.notification.create({
      data: {
        tenantId: "leadforge",
        space: "solar",
        userId: registered.userId,
        type: "saas.isolation",
        title: marker,
        message: marker,
      },
    });

    await expect(
      runWithRequestContext(contexto(registered.userId), () =>
        getCurrentTenantId(),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const valor = await encode({
      token: { id: registered.userId, tenantId: "leadforge" },
      secret: SEGREDO,
      salt: "authjs.session-token",
    });
    const res = await request(app.getHttpServer())
      .get("/api/painel/notificacoes")
      .set("Cookie", `authjs.session-token=${valor}`);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain(marker);
    expect(
      await prisma.notification.count({ where: { message: marker } }),
    ).toBe(1);
  });

  it("conta do cadastro recebe 403 em toda rota GET protegida do Nest (Bug-021)", async () => {
    const userId = await criarContaDeCadastro("varredura");
    const cookie = await cookieDaConta(userId);
    const rotas = listarRotasGet().filter((r) => r.startsWith("/api/"));
    expect(rotas.length).toBeGreaterThan(40);

    const furos: string[] = [];
    let protegidas = 0;
    for (const rota of rotas) {
      const anonima = await request(app.getHttpServer()).get(rota);
      // Rota pública (@Public) responde sem sessão: fora do escopo do bloqueio.
      if (anonima.status !== 401) continue;
      protegidas += 1;
      const res = await request(app.getHttpServer())
        .get(rota)
        .set("Cookie", cookie);
      if (res.status !== 403) furos.push(`${rota} -> ${res.status}`);
    }
    expect(protegidas).toBeGreaterThan(40);
    expect(furos).toEqual([]);
  }, 120_000);

  it("agência mantém o acesso: admin e colaborador com vínculo ativo", async () => {
    for (const dados of [
      { role: "admin", spaces: [] as string[] },
      { role: "colaborador", spaces: ["marketing"] },
    ]) {
      const user = await prisma.user.create({
        data: {
          email: `${randomUUID()}@agencia-iso.test`,
          password: "x",
          name: "Agência",
          role: dados.role,
          spaces: dados.spaces,
        },
      });
      ids.push(user.id);
      await prisma.tenantMembership.create({
        data: { tenantId: "leadforge", userId: user.id, active: true },
      });
      const cookie = await cookieDaConta(user.id);
      for (const rota of [
        "/api/painel/acessos",
        "/api/painel/clientes",
        "/api/painel/equipe",
        "/api/painel/notificacoes",
      ]) {
        const res = await request(app.getHttpServer())
          .get(rota)
          .set("Cookie", cookie);
        expect(res.status, `${dados.role} ${rota}`).toBe(200);
      }
    }
  });

  it("conta do cadastro que ganha tenant próprio segue 403 nas rotas da agência (I.2)", async () => {
    const userId = await criarContaDeCadastro("vinculada");
    const cookie = await cookieDaConta(userId);
    const antes = await request(app.getHttpServer())
      .get("/api/painel/notificacoes")
      .set("Cookie", cookie);
    expect(antes.status).toBe(403);

    const tenantId = `iso-${randomUUID().slice(0, 8)}`;
    tenantsCriados.push(tenantId);
    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, name: tenantId },
    });
    await prisma.tenantMembership.create({
      data: { tenantId, userId, role: "member", active: true },
    });
    const depois = await request(app.getHttpServer())
      .get("/api/painel/notificacoes")
      .set("Cookie", cookie);
    expect(depois.status).toBe(403);
  });

  it("vínculo inativo ou ambíguo da agência: 403, sem corrigir nada", async () => {
    const tenantId = `iso-${randomUUID().slice(0, 8)}`;
    tenantsCriados.push(tenantId);
    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, name: tenantId },
    });
    const criar = async (nome: string) => {
      const u = await prisma.user.create({
        data: {
          email: `${randomUUID()}@${nome}.test`,
          password: "x",
          name: nome,
          role: "admin",
        },
      });
      ids.push(u.id);
      return u.id;
    };
    const revogado = await criar("revogado");
    await prisma.tenantMembership.create({
      data: { tenantId: "leadforge", userId: revogado, active: false },
    });
    const duplo = await criar("duplo");
    await prisma.tenantMembership.createMany({
      data: [
        { tenantId: "leadforge", userId: duplo, active: true },
        { tenantId, userId: duplo, active: true },
      ],
    });
    for (const userId of [revogado, duplo]) {
      const res = await request(app.getHttpServer())
        .get("/api/painel/notificacoes")
        .set("Cookie", await cookieDaConta(userId));
      expect(res.status, userId).toBe(403);
    }
    // Nada foi corrigido: os vínculos seguem como estavam.
    expect(
      await prisma.tenantMembership.count({ where: { userId: duplo } }),
    ).toBe(2);
  });

  it("sessão inativa, expirada ou adulterada nunca chega ao dado (401)", async () => {
    const inativo = await prisma.user.create({
      data: {
        email: `${randomUUID()}@inativo-iso.test`,
        password: "x",
        name: "Inativo",
        role: "admin",
        active: false,
      },
    });
    ids.push(inativo.id);
    const ativo = await prisma.user.create({
      data: {
        email: `${randomUUID()}@expirado-iso.test`,
        password: "x",
        name: "Expirado",
        role: "admin",
      },
    });
    ids.push(ativo.id);
    const expirada = await encode({
      token: { id: ativo.id, sessionExpiresAt: Date.now() - 60_000 },
      secret: SEGREDO,
      salt: "authjs.session-token",
    });
    const outroSegredo = await encode({
      token: { id: ativo.id },
      secret: "segredo-errado-somente-local",
      salt: "authjs.session-token",
    });
    const cookies = [
      await cookieDaConta(inativo.id),
      `authjs.session-token=${expirada}`,
      `authjs.session-token=${outroSegredo}`,
      "authjs.session-token=lixo",
    ];
    for (const cookie of cookies) {
      const res = await request(app.getHttpServer())
        .get("/api/painel/acessos")
        .set("Cookie", cookie);
      expect(res.status).toBe(401);
    }
  });

  it("tenant, espaço e organização enviados pelo cliente não abrem a porta (IDOR)", async () => {
    const userId = await criarContaDeCadastro("idor");
    const cookie = await cookieDaConta(userId);
    for (const rota of [
      "/api/painel/clientes?tenantId=leadforge&organizationId=x",
      "/api/painel/acessos?tenantId=leadforge&space=marketing",
      "/api/painel/crm?tenantId=leadforge&space=solar",
    ]) {
      const res = await request(app.getHttpServer())
        .get(rota)
        .set("Cookie", `${cookie}; lf_space=solar`)
        .set("X-LeadForge-Space", "solar")
        .set("X-Tenant-Id", "leadforge");
      expect(res.status, rota).toBe(403);
    }
  });

  it("cofre de acessos: lista e estatísticas fechadas à conta do cadastro (Bug-021)", async () => {
    const userId = await criarContaDeCadastro("cofre");
    const cookie = await cookieDaConta(userId);
    const res = await request(app.getHttpServer())
      .get("/api/painel/acessos")
      .set("Cookie", cookie);
    expect(res.status).toBe(403);
  });

  it("espaço ativo recusa a conta do cadastro em vez de cair em marketing (Bug-021)", async () => {
    const userId = await criarContaDeCadastro("espaco");
    await expect(
      runWithRequestContext(contexto(userId), () => getActiveSpaceId()),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      runWithRequestContext(contexto(userId), () => getAllowedSpaceIds()),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
