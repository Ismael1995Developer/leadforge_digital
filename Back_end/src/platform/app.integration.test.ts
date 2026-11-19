/**
 * Backend NestJS de ponta a ponta (HTTP real via supertest, Postgres real):
 * guard que nega por padrão, sessão do Auth.js com as regras do Next, chave
 * de API de agente, isolamento entre requisições simultâneas e o formato de
 * erro único. O controller protegido abaixo existe SÓ neste teste.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npx vitest run Back_end/src/platform/app.integration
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
import { requireTestDatabaseUrl } from "../../../test/guard-database";
requireTestDatabaseUrl();
// O NextAuth NÃO pode ser consultado pelo backend NestJS: se for, o teste cai.
vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado dentro do backend NestJS");
  }),
}));
import { Controller, Get, type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { generateApiKey, hashApiKey } from "@backend/lib/auth/api-key-format";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { AppModule } from "../app.module";
import { installAgencyTenant } from "../../../test/agency-tenant";

const SEGREDO = "segredo-de-teste-do-backend-somente-local";

@Controller("teste-quem-sou")
class QuemSouController {
  @Get()
  async quemSou() {
    const p = await getRequestPrincipal();
    return {
      id: p?.id,
      via: p?.via,
      tenantId: await getCurrentTenantId(),
      espaco: await getActiveSpaceId(),
    };
  }
}

const sfx = randomUUID().slice(0, 8);
const TA = `nst-a-${sfx}`;
installAgencyTenant(TA);
const criados = { users: [] as string[], tenants: [] as string[] };
let app: INestApplication;
const segredoOriginal = process.env.AUTH_SECRET;

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [QuemSouController],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
});

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
});

beforeEach(async () => {
  await prisma.tenant.create({ data: { id: TA, slug: TA, name: TA } });
  criados.tenants.push(TA);
});

afterEach(async () => {
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

async function pessoa(
  opts: { spaces?: string[]; sessionsValidFrom?: Date } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest.test`,
      password: "x",
      name: "Pessoa",
      role: "colaborador",
      spaces: opts.spaces ?? ["solar"],
      sessionsValidFrom: opts.sessionsValidFrom ?? null,
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId: TA, userId: user.id, role: "member", active: true },
  });
  const valor = await encode({
    token: { id: user.id },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return { user, cookie: `authjs.session-token=${valor}` };
}

describe("rotas públicas e formato de erro", () => {
  it("/health e /health/ready respondem sem credencial", async () => {
    await request(app.getHttpServer())
      .get("/health")
      .expect(200, { status: "ok" });
    const ready = await request(app.getHttpServer())
      .get("/health/ready")
      .expect(200);
    // Feature-045.10: o tempo do SELECT 1 vem junto.
    expect(ready.body).toMatchObject({ status: "ok" });
    expect(typeof ready.body.dbMs).toBe("number");
  });

  it("rota inexistente: 404 no formato { error }", async () => {
    const r = await request(app.getHttpServer()).get("/nao-existe");
    expect(r.status).toBe(404);
    expect(typeof r.body.error).toBe("string");
  });
});

describe("nega por padrão", () => {
  it("rota sem @Public e sem credencial: 401 no formato de sempre", async () => {
    const r = await request(app.getHttpServer()).get("/teste-quem-sou");
    expect(r.status).toBe(401);
    expect(Object.keys(r.body)).toEqual(["error"]);
  });

  it("sessão revogada não passa", async () => {
    const { cookie } = await pessoa({
      sessionsValidFrom: new Date(Date.now() + 60 * 60 * 1000),
    });
    await request(app.getHttpServer())
      .get("/teste-quem-sou")
      .set("Cookie", cookie)
      .expect(401);
  });
});

describe("sessão do painel e chave de API", () => {
  it("cookie do Auth.js: usuário, tenant e espaço resolvidos pelo domínio", async () => {
    const { user, cookie } = await pessoa({ spaces: ["solar"] });
    const r = await request(app.getHttpServer())
      .get("/teste-quem-sou")
      .set("Cookie", `${cookie}; lf_space=marketing`)
      .expect(200);
    // forçar "marketing" pelo cookie não vale: só "solar" é dele
    expect(r.body).toEqual({
      id: user.id,
      via: "session",
      tenantId: TA,
      espaco: "solar",
    });
  });

  it("chave de API do agente: tenant da chave e espaço do header", async () => {
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@agente.test`,
        password: "x",
        name: "Agente",
        role: "colaborador",
        kind: "AI",
        spaces: ["marketing", "solar"],
      },
    });
    criados.users.push(user.id);
    await prisma.tenantMembership.create({
      data: { tenantId: TA, userId: user.id, role: "member", active: true },
    });
    const { key, prefix } = generateApiKey();
    await prisma.userApiKey.create({
      data: {
        tenantId: TA,
        userId: user.id,
        name: "t",
        prefix,
        keyHash: hashApiKey(key),
      },
    });
    const r = await request(app.getHttpServer())
      .get("/teste-quem-sou")
      .set("Authorization", `Bearer ${key}`)
      .set("X-LeadForge-Space", "solar")
      .expect(200);
    expect(r.body).toEqual({
      id: user.id,
      via: "api-key",
      tenantId: TA,
      espaco: "solar",
    });
  });

  it("requisições simultâneas não enxergam a sessão umas das outras", async () => {
    const pessoas = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        pessoa({ spaces: [i % 2 ? "solar" : "marketing"] }),
      ),
    );
    const respostas = await Promise.all(
      pessoas.map(({ cookie }) =>
        request(app.getHttpServer())
          .get("/teste-quem-sou")
          .set("Cookie", cookie),
      ),
    );
    respostas.forEach((r, i) => {
      expect(r.status).toBe(200);
      expect(r.body.id).toBe(pessoas[i].user.id);
      expect(r.body.espaco).toBe(i % 2 ? "solar" : "marketing");
    });
  });
});
