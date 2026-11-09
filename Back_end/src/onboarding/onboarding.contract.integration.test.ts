/**
 * Contrato Next ↔ Nest do domínio onboarding (PR 8.1).
 *
 *   npx vitest run Back_end/src/onboarding/onboarding.contract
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

const SEGREDO = "segredo-contrato-onboarding-somente-local";
const SPACE = "solar";
const sfx = randomUUID().slice(0, 8);
const TA = `onb-a-${sfx}`;
installAgencyTenant(TA);
const criados = {
  users: [] as string[],
  tenants: [] as string[],
  submissions: [] as string[],
  deals: [] as string[],
  clients: [] as string[],
  docs: [] as string[],
};
let app: INestApplication;
const segredoOriginal = process.env.AUTH_SECRET;

/** PNG 1×1 mínimo. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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
});

beforeEach(async () => {
  await prisma.tenant.create({ data: { id: TA, slug: TA, name: TA } });
  criados.tenants.push(TA);
});

afterEach(async () => {
  if (criados.docs.length) {
    await prisma.onboardingDocument.deleteMany({
      where: { id: { in: criados.docs.splice(0) } },
    });
  }
  if (criados.submissions.length) {
    await prisma.onboardingSubmission.deleteMany({
      where: { id: { in: criados.submissions.splice(0) } },
    });
  }
  if (criados.deals.length) {
    await prisma.deal.deleteMany({
      where: { id: { in: criados.deals.splice(0) } },
    });
  }
  if (criados.clients.length) {
    await prisma.client.deleteMany({
      where: { id: { in: criados.clients.splice(0) } },
    });
  }
  await prisma.tenantMembership.deleteMany({ where: { tenantId: TA } });
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({
    where: { id: { in: criados.tenants.splice(0) } },
  });
});

async function pessoa() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-onboarding.test`,
      password: "x",
      name: "Pessoa Onboarding",
      role: "colaborador",
      kind: "HUMAN",
      spaces: [SPACE],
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
  return { cookie: `authjs.session-token=${valor}; lf_space=${SPACE}` };
}

describe("Nest onboarding — autenticação", () => {
  it.each([
    ["get", "/api/painel/onboarding/inexistente"],
    ["get", "/api/painel/onboarding/by-deal/inexistente"],
    ["post", "/api/painel/onboarding"],
  ] as const)("%s %s sem cookie → 401", async (method, path) => {
    const res = await request(app.getHttpServer())[method](path);
    expect(res.status).toBe(401);
  });
});

describe("Nest onboarding — contrato com o Next", () => {
  it("cria, lê, busca por deal, sobe e baixa documento", async () => {
    const { cookie } = await pessoa();
    const criado = await request(app.getHttpServer())
      .post("/api/painel/onboarding")
      .set("Cookie", cookie)
      .send({
        companyName: `Empresa Nest ${sfx}`,
        answers: {},
      })
      .expect(201);

    expect(criado.body.submission?.id).toBeTruthy();
    expect(criado.body.submission?.dealId).toBeTruthy();
    criados.submissions.push(criado.body.submission.id);
    if (criado.body.submission.dealId)
      criados.deals.push(criado.body.submission.dealId);
    if (criado.body.submission.clientId)
      criados.clients.push(criado.body.submission.clientId);

    const um = await request(app.getHttpServer())
      .get(`/api/painel/onboarding/${criado.body.submission.id}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(um.body.submission.id).toBe(criado.body.submission.id);

    const porDeal = await request(app.getHttpServer())
      .get(
        `/api/painel/onboarding/by-deal/${criado.body.submission.dealId as string}`,
      )
      .set("Cookie", cookie)
      .expect(200);
    expect(porDeal.body.submission?.id).toBe(criado.body.submission.id);

    const semDeal = await request(app.getHttpServer())
      .get(`/api/painel/onboarding/by-deal/${randomUUID()}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(semDeal.body.submission).toBeNull();

    const doc = await request(app.getHttpServer())
      .post(
        `/api/painel/onboarding/${criado.body.submission.id as string}/documentos`,
      )
      .set("Cookie", cookie)
      .field("kind", "logotipo")
      .attach("file", PNG, "logo.png")
      .expect(201);
    expect(doc.body.document?.id).toBeTruthy();
    criados.docs.push(doc.body.document.id);

    const dl = await request(app.getHttpServer())
      .get(
        `/api/painel/onboarding/documentos/${doc.body.document.id as string}/download`,
      )
      .set("Cookie", cookie)
      .expect(200);
    expect(dl.headers["content-type"]).toMatch(/image|octet-stream/);

    // SEC-008: o MIME declarado no upload não pode virar página na origem.
    const html = await request(app.getHttpServer())
      .post(
        `/api/painel/onboarding/${criado.body.submission.id as string}/documentos`,
      )
      .set("Cookie", cookie)
      .field("kind", "logotipo")
      .attach("file", Buffer.from("<script>1</script>"), {
        filename: "x.html",
        contentType: "text/html",
      })
      .expect(201);
    criados.docs.push(html.body.document.id);
    const dlHtml = await request(app.getHttpServer())
      .get(
        `/api/painel/onboarding/documentos/${html.body.document.id as string}/download`,
      )
      .set("Cookie", cookie)
      .expect(200);
    expect(dlHtml.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(dlHtml.headers["content-type"]).toMatch(
      /^application\/octet-stream/,
    );
    expect(dlHtml.headers["x-content-type-options"]).toBe("nosniff");
  });
});
