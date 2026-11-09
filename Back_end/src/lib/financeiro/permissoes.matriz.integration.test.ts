/**
 * A matriz de permissões do Financeiro, exercitada de ponta a ponta.
 *
 * Os quatro perfis × as quatro superfícies que mostram dinheiro: listagem e
 * totais do Financeiro, radar do Dashboard, e dashboard financeiro do espaço.
 * O que se prova é sempre a MESMA pergunta: o valor do salário aparece?
 *
 * As asserções procuram o número e o nome no JSON inteiro da resposta — não
 * em campos escolhidos a dedo. Um vazamento novo (num campo que ainda não
 * existe, num agregado que alguém somar depois) cai aqui sem ninguém precisar
 * lembrar de atualizar o teste.
 *
 * Como rodar localmente:
 *   npm run test -- financeiro/permissoes.matriz
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const cookieStore: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => {
      cookieStore[name] = value;
    },
  }),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { FinanceiroController } from "@backend/financeiro/financeiro.controller";
import { GET as dashboardFinanceiro } from "@/app/api/painel/dashboard/financeiro/route";
import { getRadar } from "@backend/lib/dashboard/radar";
import { nestAsJson, queryOf } from "../../../../test/nest-as-response";
import { canSeeFinanceSensitive } from "./authz";
import { installAgencyTenant } from "../../../../test/agency-tenant";

const financeiro = new FinanceiroController();
const listarFinanceiro = (req: NextRequest) =>
  nestAsJson(() => financeiro.listar(queryOf(req)));

const sufixo = randomUUID().slice(0, 8);
const TENANT = `matriz-${sufixo}`;
installAgencyTenant(TENANT);
const SPACE = "marketing";

/** Valores distintos e improváveis: se um deles aparecer, é vazamento. */
const SALARIO = 7321.55;
const PAYOUT = 12345.67;
const OPERACIONAL = 100.25;
const NOME_PESSOA = "Fulano de Tal";
/** Folha lançada à mão: sem categoria, sem vínculo — só o texto denuncia. */
const SALARIO_SEM_CATEGORIA = 4455.99;

const criados = { users: [] as string[], invoices: [] as string[] };

async function lancamento(
  category: string | null,
  description: string,
  amount: number,
) {
  const dueDate = new Date();
  dueDate.setUTCHours(0, 0, 0, 0);
  dueDate.setUTCDate(dueDate.getUTCDate() + 1);
  const i = await prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      type: "PAYABLE",
      description,
      amount,
      dueDate,
      status: "PENDING",
      recurring: true,
      category,
    },
  });
  criados.invoices.push(i.id);
  return i;
}

type Perfil = "colaborador" | "admin" | "owner" | "master";

async function usuario(perfil: Perfil) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Teste",
      role: perfil === "colaborador" ? "colaborador" : "admin",
      isMasterAdmin: perfil === "master",
      spaces: [SPACE],
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: {
      tenantId: TENANT,
      userId: user.id,
      role: perfil === "owner" ? "owner" : "member",
      active: true,
    },
  });
  vi.mocked(auth).mockResolvedValue({
    user: {
      id: user.id,
      role: perfil === "colaborador" ? "colaborador" : "admin",
      name: "Teste",
      tenantId: TENANT,
    },
  } as unknown as Awaited<ReturnType<typeof auth>>);
  return user;
}

const req = (path = "") =>
  new NextRequest(`http://localhost/api/painel${path}`);

/** O texto completo da resposta — é nele que se procura o vazamento. */
async function corpo(res: Response): Promise<string> {
  return res.text();
}

/** Quem pode ver remuneração: só dono da conta e Master. */
const PODE_VER: Record<Perfil, boolean> = {
  colaborador: false,
  admin: false,
  owner: true,
  master: true,
};

beforeEach(async () => {
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  cookieStore.lf_space = SPACE;
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
  await lancamento(
    "Folha de pagamento",
    `Pagar colaborador — ${NOME_PESSOA}`,
    SALARIO,
  );
  await lancamento("Distribuição de lucro", "Lucro 2026-02 (40%)", PAYOUT);
  await lancamento("Internet", "Conta de internet", OPERACIONAL);
  // O caso mais comum do banco real: 138 das 143 despesas vivas NÃO têm
  // categoria nenhuma, e nenhuma tem `userSpaceRoleId`. Se a proteção
  // dependesse só da categoria, este aqui vazaria.
  await lancamento(
    null,
    "Salário de setembro — Beltrano",
    SALARIO_SEM_CATEGORIA,
  );
});

afterEach(async () => {
  const inv = criados.invoices.splice(0);
  if (inv.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: inv } } });
  }
  const u = criados.users.splice(0);
  if (u.length) {
    await prisma.userActivityEvent.deleteMany({ where: { userId: { in: u } } });
    await prisma.tenantMembership.deleteMany({ where: { userId: { in: u } } });
    await prisma.user.deleteMany({ where: { id: { in: u } } });
  }
  await prisma.userActivityEvent.deleteMany({ where: { tenantId: TENANT } });
  await prisma.invoice.deleteMany({ where: { tenantId: TENANT } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
});

describe("matriz de permissões — Financeiro (listagem e totais)", () => {
  const ACESSO: Record<Perfil, number> = {
    colaborador: 403,
    admin: 200,
    owner: 200,
    master: 200,
  };

  for (const perfil of Object.keys(ACESSO) as Perfil[]) {
    it(`${perfil}: HTTP ${ACESSO[perfil]}`, async () => {
      await usuario(perfil);
      expect((await listarFinanceiro(req("/financeiro"))).status).toBe(
        ACESSO[perfil],
      );
    });

    it(`${perfil}: salário ${PODE_VER[perfil] ? "visível" : "AUSENTE"} do JSON`, async () => {
      await usuario(perfil);
      const res = await listarFinanceiro(req("/financeiro"));
      const texto = await corpo(res);

      if (!PODE_VER[perfil]) {
        // Nem o valor, nem o nome da pessoa, nem o payout — em lugar nenhum
        // da resposta: nem na lista, nem em total, nem em contagem.
        expect(texto).not.toContain(String(SALARIO));
        expect(texto).not.toContain(NOME_PESSOA);
        expect(texto).not.toContain(String(PAYOUT));
        expect(texto).not.toContain("(40%)");
        // Salário SEM categoria convencional também não pode sair.
        expect(texto).not.toContain(String(SALARIO_SEM_CATEGORIA));
        expect(texto).not.toContain("Beltrano");
      } else {
        expect(texto).toContain(String(SALARIO));
        expect(texto).toContain(NOME_PESSOA);
      }
    });
  }

  it("admin vê o operacional — a rotina dele não foi quebrada", async () => {
    await usuario("admin");
    const texto = await corpo(await listarFinanceiro(req("/financeiro")));
    expect(texto).toContain("Conta de internet");
    expect(texto).toContain(String(OPERACIONAL));
  });

  it("totais restritos vêm NULOS, jamais como zero", async () => {
    await usuario("admin");
    const body = await (await listarFinanceiro(req("/financeiro"))).json();

    // Zero seria uma informação falsa apresentável como "R$ 0,00" na tela.
    expect(body.stats.saldoCaixa).toBeNull();
    expect(body.stats.lucroAcumulado).toBeNull();
    expect(body.stats.saldoCaixa).not.toBe(0);
    expect(body.stats.lucroAcumulado).not.toBe(0);
    // E o parcial é declarado, para a tela poder rotular.
    expect(body.stats.partial).toBe(true);
  });

  it("para quem pode ver, os mesmos totais são números de verdade", async () => {
    await usuario("owner");
    const body = await (await listarFinanceiro(req("/financeiro"))).json();
    expect(body.stats.partial).toBe(false);
    expect(typeof body.stats.saldoCaixa).toBe("number");
    expect(typeof body.stats.lucroAcumulado).toBe("number");
  });
});

describe("matriz de permissões — radar do Dashboard", () => {
  for (const perfil of [
    "colaborador",
    "admin",
    "owner",
    "master",
  ] as Perfil[]) {
    it(`${perfil}: remuneração ${PODE_VER[perfil] ? "entra" : "NÃO entra"} no radar`, async () => {
      await usuario(perfil);
      const sensivel = await canSeeFinanceSensitive();
      expect(sensivel).toBe(PODE_VER[perfil]);

      const radar = await getRadar(SPACE, {
        crm: false,
        finance: true,
        sensitive: sensivel,
        tenantId: TENANT,
      });
      const texto = JSON.stringify(radar);
      if (!PODE_VER[perfil]) {
        expect(texto).not.toContain(NOME_PESSOA);
        expect(texto).not.toContain(String(SALARIO));
        expect(texto).not.toContain("(40%)");
      } else {
        expect(texto).toContain(NOME_PESSOA);
      }
    });
  }
});

describe("matriz de permissões — dashboard financeiro do espaço", () => {
  const ACESSO: Record<Perfil, number> = {
    colaborador: 403,
    admin: 200,
    owner: 200,
    master: 200,
  };

  for (const perfil of Object.keys(ACESSO) as Perfil[]) {
    it(`${perfil}: HTTP ${ACESSO[perfil]}, sem folha no corpo`, async () => {
      await usuario(perfil);
      const res = await dashboardFinanceiro(req("/dashboard/financeiro"));
      expect(res.status).toBe(ACESSO[perfil]);

      const texto = await corpo(res);
      if (!PODE_VER[perfil]) {
        // O ranking é POR CATEGORIA: "Folha de pagamento" somada sairia aqui.
        expect(texto).not.toContain(String(SALARIO));
        expect(texto).not.toContain("Folha de pagamento");
        expect(texto).not.toContain("Distribuição de lucro");
      }
    });
  }

  it("admin recebe o parcial declarado, não um total disfarçado", async () => {
    await usuario("admin");
    const body = await (
      await dashboardFinanceiro(req("/dashboard/financeiro"))
    ).json();
    expect(body.partial).toBe(true);
  });

  it("dono recebe tudo e o parcial é falso", async () => {
    await usuario("owner");
    const body = await (
      await dashboardFinanceiro(req("/dashboard/financeiro"))
    ).json();
    expect(body.partial).toBe(false);
    expect(JSON.stringify(body)).toContain("Folha de pagamento");
  });
});
