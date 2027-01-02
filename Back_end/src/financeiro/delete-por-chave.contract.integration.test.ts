/**
 * Feature-081 — `DELETE /api/painel/financeiro/:id` por chave de agente, com a
 * concessão DELETE no espaço. Nest real, chave real e Postgres de teste.
 *
 *   npx vitest run Back_end/src/financeiro/delete-por-chave.contract
 */
import "reflect-metadata";
import { randomUUID } from "crypto";
import {
  afterAll,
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
import type { FinanceGrantCapability, Prisma } from "@prisma/client";
import { type INestApplication } from "@nestjs/common";
import { NextRequest } from "next/server";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { prisma } from "@backend/lib/prisma";
import { generateApiKey, hashApiKey } from "@backend/lib/auth/api-key-format";
import { setFinanceGrants } from "@backend/lib/financeiro/access-grants";
import { runWithRequestContext } from "@backend/lib/auth/request-context";
import { PUT as concederPelaRota } from "@/app/api/painel/usuarios/[id]/acesso-financeiro/route";
import { AppModule } from "../app.module";
import { installAgencyTenant } from "../../../test/agency-tenant";

const SEGREDO = "segredo-contrato-delete-por-chave-somente-local";
const TENANT = `del-chave-${randomUUID().slice(0, 8)}`;
installAgencyTenant(TENANT);
const SCOPE = { tenantId: TENANT, actorId: "dono-teste", master: false };
const ESPACO = "particular";

let app: INestApplication;
let agente = "";
let pessoa = "";
let adminCookie = "";
let chave = "";
let chaveId = "";
const segredoOriginal = process.env.AUTH_SECRET;

async function usuario(kind: "AI" | "HUMAN", role: string) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@delete-chave.test`,
      password: "x",
      name: `${kind} ${role}`,
      role,
      kind,
      spaces: [ESPACO, "marketing"],
    },
  });
  await prisma.tenantMembership.create({
    data: { tenantId: TENANT, userId: user.id, role: "member", active: true },
  });
  return user.id;
}

const titulo = (over: Partial<Prisma.InvoiceUncheckedCreateInput> = {}) =>
  prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: ESPACO,
      type: "PAYABLE",
      description: "Conta duplicada",
      amount: "100.00",
      dueDate: new Date("2027-03-10"),
      status: "CANCELLED",
      cancelReason: "duplicado",
      ...over,
    },
  });

const conceder = (caps: FinanceGrantCapability[], space = ESPACO) =>
  setFinanceGrants(agente, space, caps, SCOPE);

const excluir = (id: string, space = ESPACO) =>
  request(app.getHttpServer())
    .delete(`/api/painel/financeiro/${id}`)
    .set("Authorization", `Bearer ${chave}`)
    .set("X-LeadForge-Space", space);

const existe = async (id: string) =>
  (await prisma.invoice.findUniqueOrThrow({ where: { id } })).deletedAt ===
  null;

const trilha = (id: string) =>
  prisma.userActivityEvent.findFirst({
    where: { tenantId: TENANT, entityId: id },
    orderBy: { createdAt: "desc" },
  });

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
  agente = await usuario("AI", "colaborador");
  pessoa = await usuario("HUMAN", "colaborador");
  const admin = await usuario("HUMAN", "admin");
  const { key, prefix } = generateApiKey();
  chave = key;
  chaveId = (
    await prisma.userApiKey.create({
      data: {
        tenantId: TENANT,
        userId: agente,
        name: "t",
        prefix,
        keyHash: hashApiKey(key),
      },
    })
  ).id;
  const sessao = await encode({
    token: { id: admin },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  adminCookie = `authjs.session-token=${sessao}; lf_space=${ESPACO}`;
});

beforeEach(async () => {
  await conceder([]);
  await conceder([], "marketing");
});

afterAll(async () => {
  const where = { tenantId: TENANT };
  await prisma.invoice.deleteMany({ where });
  await prisma.financeAccessGrant.deleteMany({ where });
  await prisma.userActivityEvent.deleteMany({ where });
  await prisma.userApiKey.deleteMany({ where });
  const ids = (
    await prisma.tenantMembership.findMany({
      where,
      select: { userId: true },
    })
  ).map((m) => m.userId);
  await prisma.tenantMembership.deleteMany({ where });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
});

describe("quem pode", () => {
  it.each([
    ["sem concessão", []],
    ["só leitura", ["READ"]],
    ["com escrita, que não inclui excluir", ["READ", "WRITE"]],
    ["com escrita e sensível", ["READ", "WRITE", "SENSITIVE"]],
  ] as [string, FinanceGrantCapability[]][])(
    "%s: 403, nada muda e a recusa é auditada",
    async (_nome, caps) => {
      await conceder(caps);
      const t = await titulo();
      expect((await excluir(t.id)).status).toBe(403);
      expect(await existe(t.id)).toBe(true);
      const evento = await trilha(t.id);
      expect(evento).toMatchObject({
        userId: agente,
        space: ESPACO,
        result: "DENIED",
      });
      expect(JSON.stringify(evento?.changes)).toContain(chaveId);
    },
  );

  it("concessão em outro espaço: 403 aqui", async () => {
    await conceder(["READ", "DELETE"], "marketing");
    const t = await titulo();
    expect((await excluir(t.id)).status).toBe(403);
    expect(await existe(t.id)).toBe(true);
  });

  it("concessão certa num espaço não alcança título de outro: 404", async () => {
    await conceder(["READ", "DELETE"], "marketing");
    const t = await titulo();
    expect((await excluir(t.id, "marketing")).status).toBe(404);
    expect(await existe(t.id)).toBe(true);
    expect((await trilha(t.id))?.result).toBe("DENIED");
  });

  it("concessão revogada: 403", async () => {
    await conceder(["READ", "DELETE"]);
    await conceder(["READ"]);
    const t = await titulo();
    expect((await excluir(t.id)).status).toBe(403);
  });

  it("com a concessão: exclusão lógica e trilha com agente, chave, espaço, id e resultado", async () => {
    await conceder(["READ", "DELETE"]);
    const t = await titulo();
    const res = await excluir(t.id);
    expect(res.status).toBe(200);
    expect(await existe(t.id)).toBe(false);
    const evento = await trilha(t.id);
    expect(evento).toMatchObject({
      type: "INVOICE_DELETED",
      userId: agente,
      space: ESPACO,
      entityId: t.id,
      result: "OK",
    });
    const gravado = JSON.stringify(evento);
    expect(gravado).toContain(chaveId);
    expect(gravado).not.toContain(chave);
    expect(gravado).not.toContain(hashApiKey(chave));
    expect((await excluir(t.id)).status).toBe(404);
  });
});

describe("o que pode ser excluído", () => {
  it.each([
    ["pendente", { status: "PENDING" }],
    ["pago", { status: "PAID", paidAt: new Date("2027-03-10") }],
    ["cancelado com data de pagamento", { paidAt: new Date("2027-03-10") }],
    ["cancelado com pagamento parcial", { paidAmount: "10.00" }],
    ["cancelado com cobrança do provedor", { paymentId: "pay-teste" }],
    ["fechamento por horas", { billingRunId: `run-${randomUUID()}` }],
    ["série do ciclo de vida", { recurrenceManagedBy: "CUSTOMER_LIFECYCLE" }],
  ] as [string, Partial<Prisma.InvoiceUncheckedCreateInput>][])(
    "%s: recusado, intocado e auditado",
    async (_nome, over) => {
      await conceder(["READ", "WRITE", "DELETE"]);
      const t = await titulo(over);
      const res = await excluir(t.id);
      expect([400, 409]).toContain(res.status);
      expect(await existe(t.id)).toBe(true);
      expect(await trilha(t.id)).toMatchObject({
        type: "INVOICE_DELETED",
        userId: agente,
        result: "DENIED",
      });
    },
  );

  it("pró-labore sem SENSITIVE é 'não encontrado'; com as duas, exclui", async () => {
    await conceder(["READ", "DELETE"]);
    const t = await titulo({ description: "Pró-labore duplicado" });
    expect((await excluir(t.id)).status).toBe(404);
    expect(await existe(t.id)).toBe(true);
    await conceder(["READ", "SENSITIVE", "DELETE"]);
    expect((await excluir(t.id)).status).toBe(200);
  });
});

describe("concessão", () => {
  it("exige READ e só vale para agente de IA", async () => {
    await expect(conceder(["DELETE"])).rejects.toThrow(/ver os lançamentos/);
    await expect(
      setFinanceGrants(pessoa, ESPACO, ["READ", "DELETE"], SCOPE),
    ).rejects.toThrow(/só para agentes de IA/);
    expect(
      await prisma.financeAccessGrant.count({
        where: { tenantId: TENANT, capability: "DELETE", revokedAt: null },
      }),
    ).toBe(0);
  });

  it("a chave não concede a si mesma", async () => {
    await conceder(["READ", "WRITE"]);
    // A rota de concessão mora no Next: o handler roda com a chave no header.
    const corpo = { space: ESPACO, capabilities: ["READ", "DELETE"] };
    const res = await runWithRequestContext(
      {
        session: async () => null,
        header: (n) =>
          n.toLowerCase() === "authorization" ? `Bearer ${chave}` : null,
        cookie: () => null,
        setCookie: () => undefined,
      },
      () =>
        concederPelaRota(
          new NextRequest("http://localhost/api", {
            method: "PUT",
            body: JSON.stringify(corpo),
          }),
          { params: Promise.resolve({ id: agente }) },
        ),
    );
    expect([401, 403]).toContain(res.status);
    expect(
      await prisma.financeAccessGrant.count({
        where: { tenantId: TENANT, capability: "DELETE", revokedAt: null },
      }),
    ).toBe(0);
  });
});

it("administrador logado continua excluindo como antes, inclusive pendente", async () => {
  const t = await titulo({ status: "PENDING" });
  const res = await request(app.getHttpServer())
    .delete(`/api/painel/financeiro/${t.id}`)
    .set("Cookie", adminCookie);
  expect(res.status).toBe(200);
  expect(await existe(t.id)).toBe(false);
});
