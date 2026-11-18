/**
 * Contrato de Gastos Variáveis (Feature-007), com sessão real.
 *
 * A aba é uma visão dos lançamentos do Financeiro: o gasto criado, editado ou
 * excluído pelas rotas de lançamento tem de aparecer (e sumir) nas duas
 * telas. As rotas novas são estáticas no prefixo `api/painel/financeiro` e
 * precisam vencer o `GET :id` (ver Bug-006).
 *
 *   npx vitest run Back_end/src/financeiro/gastos-variaveis.contract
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

const SEGREDO = "segredo-contrato-gastos-variaveis-somente-local";
const SPACE = "particular";
const TENANT = `gv-contrato-${randomUUID().slice(0, 8)}`;
installAgencyTenant(TENANT);
const OUTRO_TENANT = `gv-outro-${randomUUID().slice(0, 8)}`;
const FINANCEIRO = "/api/painel/financeiro";
const GASTOS = `${FINANCEIRO}/gastos-variaveis`;
const ORCAMENTOS = `${FINANCEIRO}/orcamentos`;

let app: INestApplication;
let adminCookie = "";
let leitorCookie = "";
let adminMarketingCookie = "";
const userIds: string[] = [];
const segredoOriginal = process.env.AUTH_SECRET;

// Mês corrente pelo relógio LOCAL, como o controller.
const hoje = new Date();
const YEAR = hoje.getFullYear();
const MONTH = hoje.getMonth() + 1;
const MM = String(MONTH).padStart(2, "0");
const HOJE = `${YEAR}-${MM}-${String(hoje.getDate()).padStart(2, "0")}`;
const proximo =
  MONTH === 12
    ? { year: YEAR + 1, month: 1 }
    : { year: YEAR, month: MONTH + 1 };

async function sessao(userId: string, space: string) {
  const valor = await encode({
    token: { id: userId },
    secret: SEGREDO,
    salt: "authjs.session-token",
  });
  return `authjs.session-token=${valor}; lf_space=${space}`;
}

async function usuario(role: string, nome: string) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@nest-gastos.test`,
      password: "x",
      name: nome,
      role,
      kind: "HUMAN",
      spaces: [SPACE, "marketing"],
    },
  });
  userIds.push(user.id);
  await prisma.tenantMembership.create({
    data: { tenantId: TENANT, userId: user.id, role: "member", active: true },
  });
  return user;
}

const http = () => request(app.getHttpServer());

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();

  for (const id of [TENANT, OUTRO_TENANT]) {
    await prisma.tenant.create({ data: { id, slug: id, name: id } });
  }
  const admin = await usuario("admin", "Admin Gastos");
  const leitor = await usuario("member", "Leitor Gastos");
  await prisma.financeAccessGrant.create({
    data: {
      tenantId: TENANT,
      userId: leitor.id,
      space: SPACE,
      capability: "READ",
      grantedById: admin.id,
    },
  });
  adminCookie = await sessao(admin.id, SPACE);
  adminMarketingCookie = await sessao(admin.id, "marketing");
  leitorCookie = await sessao(leitor.id, SPACE);
});

afterAll(async () => {
  const where = { tenantId: { in: [TENANT, OUTRO_TENANT] } };
  await prisma.invoice.deleteMany({ where });
  await prisma.financeBudget.deleteMany({ where });
  await prisma.financeAccessGrant.deleteMany({ where });
  await prisma.userActivityEvent.deleteMany({ where });
  await prisma.tenantMembership.deleteMany({ where });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.tenant.deleteMany({
    where: { id: { in: [TENANT, OUTRO_TENANT] } },
  });
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
});

type Tab = {
  slug: string;
  category: string;
  summary: { spent: number; budget: number | null; over: boolean };
  budget: { amount: number | null; inherited: boolean };
};
const aba = (body: { tabs: Tab[] }, slug: string) =>
  body.tabs.find((t) => t.slug === slug)!;

describe("Gastos Variáveis — mesmo lançamento nas duas telas", () => {
  let invoiceId = "";

  it("gasto criado pelo Financeiro aparece na aba e na listagem", async () => {
    const criado = await http()
      .post(FINANCEIRO)
      .set("Cookie", adminCookie)
      .send({
        type: "PAYABLE",
        description: "Posto da esquina",
        amount: 150,
        dueDate: HOJE,
        status: "PAID",
        paidAt: HOJE,
        paymentMethod: "pix",
        category: "Gasolina",
      });
    expect(criado.status).toBe(201);
    invoiceId = criado.body.invoice.id;

    const gastos = await http()
      .get(`${GASTOS}?aba=gasolina&month=${MONTH}&year=${YEAR}`)
      .set("Cookie", adminCookie);
    expect(gastos.status).toBe(200);
    expect(gastos.body.aba).toBe("gasolina");
    expect(gastos.body.space).toBe(SPACE);
    expect(gastos.body.tabs).toHaveLength(6);
    expect(gastos.body.invoices.map((i: { id: string }) => i.id)).toEqual([
      invoiceId,
    ]);
    expect(aba(gastos.body, "gasolina").summary.spent).toBe(150);
    expect(aba(gastos.body, "lazer").summary.spent).toBe(0);

    const lista = await http()
      .get(`${FINANCEIRO}?category=Gasolina`)
      .set("Cookie", adminCookie);
    expect(lista.status).toBe(200);
    expect(lista.body.invoices.map((i: { id: string }) => i.id)).toContain(
      invoiceId,
    );
  });

  it("edição pelo Financeiro reflete na aba", async () => {
    const editado = await http()
      .patch(`${FINANCEIRO}/${invoiceId}`)
      .set("Cookie", adminCookie)
      .send({ amount: 180 });
    expect(editado.status).toBe(200);

    const gastos = await http()
      .get(`${GASTOS}?aba=gasolina`)
      .set("Cookie", adminCookie);
    expect(aba(gastos.body, "gasolina").summary.spent).toBe(180);
    expect(gastos.body.invoices[0].amount).toBe(180);
  });

  it("orçamento estourado marca a aba; repetir o PUT não duplica", async () => {
    const corpo = {
      year: YEAR,
      month: MONTH,
      items: [{ category: "Gasolina", amount: 100 }],
    };
    for (let i = 0; i < 2; i++) {
      const res = await http()
        .put(ORCAMENTOS)
        .set("Cookie", adminCookie)
        .send(corpo);
      expect(res.status).toBe(200);
    }
    expect(
      await prisma.financeBudget.count({
        where: { tenantId: TENANT, space: SPACE },
      }),
    ).toBe(1);

    const gastos = await http()
      .get(`${GASTOS}?aba=gasolina`)
      .set("Cookie", adminCookie);
    const gasolina = aba(gastos.body, "gasolina");
    expect(gasolina.summary.budget).toBe(100);
    expect(gasolina.summary.over).toBe(true);

    const seguinte = await http()
      .get(`${ORCAMENTOS}?month=${proximo.month}&year=${proximo.year}`)
      .set("Cookie", adminCookie);
    const herdado = seguinte.body.budgets.find(
      (b: { category: string }) => b.category === "Gasolina",
    );
    expect(herdado).toMatchObject({ amount: 100, inherited: true });
  });

  it("exclusão pelo Financeiro tira o gasto das duas telas", async () => {
    const apagado = await http()
      .delete(`${FINANCEIRO}/${invoiceId}`)
      .set("Cookie", adminCookie);
    expect(apagado.status).toBe(200);

    const gastos = await http()
      .get(`${GASTOS}?aba=gasolina`)
      .set("Cookie", adminCookie);
    expect(gastos.body.invoices).toEqual([]);
    expect(aba(gastos.body, "gasolina").summary.spent).toBe(0);

    const lista = await http()
      .get(`${FINANCEIRO}?category=Gasolina`)
      .set("Cookie", adminCookie);
    expect(lista.body.invoices.map((i: { id: string }) => i.id)).not.toContain(
      invoiceId,
    );
  });
});

describe("Gastos Variáveis — escopo e permissão", () => {
  it("categoria fora das abas é recusada", async () => {
    const res = await http()
      .put(ORCAMENTOS)
      .set("Cookie", adminCookie)
      .send({
        year: YEAR,
        month: MONTH,
        items: [{ category: "Transporte", amount: 50 }],
      });
    expect(res.status).toBe(400);
  });

  it("espaço sem Gastos Variáveis responde 404 (não cai no GET :id)", async () => {
    for (const path of [GASTOS, ORCAMENTOS]) {
      const res = await http().get(path).set("Cookie", adminMarketingCookie);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Gastos Variáveis não existe neste espaço.");
    }
  });

  it("quem só lê vê a aba e recebe 403 ao gravar orçamento", async () => {
    const leitura = await http().get(GASTOS).set("Cookie", leitorCookie);
    expect(leitura.status).toBe(200);
    expect(leitura.body.canDelete).toBe(false);

    const escrita = await http()
      .put(ORCAMENTOS)
      .set("Cookie", leitorCookie)
      .send({
        year: YEAR,
        month: MONTH,
        items: [{ category: "Lanches", amount: 50 }],
      });
    expect(escrita.status).toBe(403);
  });

  it("orçamento de outro tenant ou de outro espaço não aparece", async () => {
    await prisma.financeBudget.createMany({
      data: [
        {
          tenantId: OUTRO_TENANT,
          space: SPACE,
          year: YEAR,
          month: MONTH,
          category: "Lanches",
          amount: 999,
        },
        {
          tenantId: TENANT,
          space: "marketing",
          year: YEAR,
          month: MONTH,
          category: "Lanches",
          amount: 888,
        },
      ],
    });
    const res = await http()
      .get(`${ORCAMENTOS}?month=${MONTH}&year=${YEAR}`)
      .set("Cookie", adminCookie);
    const lanches = res.body.budgets.find(
      (b: { category: string }) => b.category === "Lanches",
    );
    expect(lanches).toMatchObject({ amount: null, source: null });
  });
});

// Bug-038: a lista do Financeiro ignorava o filtro de mês/ano (só os totais
// do topo o usavam) — a tela abre no mês atual e dizia "no mês" sobre uma
// lista de todos os meses.
describe("Financeiro — a lista respeita o filtro de mês/ano (Bug-038)", () => {
  it("com mês e ano, a lista (inteira ou paginada) traz só os lançamentos do mês", async () => {
    const prefixo = `Bug038 ${randomUUID().slice(0, 6)}`;
    const base = {
      tenantId: TENANT,
      space: SPACE,
      type: "RECEIVABLE" as const,
      amount: 10,
    };
    await prisma.invoice.createMany({
      data: [
        {
          ...base,
          description: `${prefixo} deste mês`,
          dueDate: new Date(`${HOJE}T12:00:00`),
        },
        {
          ...base,
          description: `${prefixo} do mês seguinte`,
          dueDate: new Date(proximo.year, proximo.month - 1, 15, 12),
        },
      ],
    });
    const doTeste = (body: { invoices: { description: string }[] }) =>
      body.invoices
        .map((i) => i.description)
        .filter((d) => d.startsWith(prefixo));

    for (const extra of ["", "&page=1"]) {
      const r = await http()
        .get(`${FINANCEIRO}?month=${MM}&year=${YEAR}${extra}`)
        .set("Cookie", adminCookie)
        .expect(200);
      expect(doTeste(r.body)).toEqual([`${prefixo} deste mês`]);
    }
    // Sem mês/ano continua trazendo todos.
    const todos = await http()
      .get(`${FINANCEIRO}?page=1`)
      .set("Cookie", adminCookie)
      .expect(200);
    expect(doTeste(todos.body)).toHaveLength(2);
  });
});
