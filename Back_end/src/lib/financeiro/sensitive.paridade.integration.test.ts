/**
 * Paridade entre o filtro SQL e a checagem em memória.
 *
 * `isSensitiveInvoice` decide o que sai da LISTA; `excludeSensitiveWhere`
 * decide o que sai dos TOTAIS. Se as duas discordassem em um único caso, o
 * lançamento sumiria da lista e continuaria somado no total — e a diferença
 * entre os dois entregaria exatamente o valor que se queria esconder.
 *
 * Por isso este teste não confere "o filtro funciona": ele confere que os
 * dois concordam, lançamento por lançamento, contra Postgres real.
 *
 * Como rodar localmente:
 *   npm run test -- financeiro/sensitive.paridade
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import { excludeSensitiveWhere, isSensitiveInvoice } from "./sensitive";

const TENANT = `parid-${randomUUID().slice(0, 8)}`;
const SPACE = "marketing";

/**
 * Casos escolhidos para cobrir o que a auditoria do banco real mostrou:
 * despesa SEM categoria (138 das 143 vivas) e sem `userSpaceRoleId`
 * (nenhuma das 143 tem) — ou seja, o texto é o único sinal.
 */
const CASOS: {
  description: string;
  category: string | null;
  /** Classificação explícita: true/false decididos, null não revisado. */
  confidential?: boolean | null;
  sensivel: boolean;
  porque: string;
}[] = [
  {
    description: "Conta de internet",
    category: "Internet",
    sensivel: false,
    porque: "custo operacional comum",
  },
  {
    description: "Aluguel do escritório",
    category: null,
    sensivel: false,
    porque: "sem categoria, sem indício de remuneração",
  },
  {
    description: "Pagar colaborador — Fulano",
    category: "Folha de pagamento",
    sensivel: true,
    porque: "categoria oficial",
  },
  {
    description: "Pagar colaborador — Sicrana",
    category: null,
    sensivel: true,
    porque: "SEM categoria — só a descrição denuncia",
  },
  {
    description: "Salário de setembro",
    category: null,
    sensivel: true,
    porque: "palavra salário na descrição",
  },
  {
    description: "SALARIO SETEMBRO",
    category: null,
    sensivel: true,
    porque: "caixa alta e sem acento",
  },
  {
    description: "Pró-labore do sócio",
    category: null,
    sensivel: true,
    porque: "pró-labore é remuneração de sócio",
  },
  {
    description: "Pro labore outubro",
    category: null,
    sensivel: true,
    porque: "variante sem hífen e sem acento",
  },
  {
    description: "Rescisão contrato de trabalho",
    category: null,
    sensivel: true,
    porque: "verba rescisória",
  },
  {
    description: "Guia INSS competência 09",
    category: null,
    sensivel: true,
    porque: "encargo sobre folha",
  },
  {
    description: "Lucro 2026-02 (40%)",
    category: "Distribuição de lucro",
    sensivel: true,
    porque: "distribuição entre sócios",
  },
  {
    description: "Décimo terceiro",
    category: null,
    sensivel: true,
    porque: "13º é remuneração",
  },
  // --- Classificação explícita: os três estados ---
  {
    description: "Consultoria jurídica trimestral",
    category: null,
    confidential: true,
    sensivel: true,
    porque: "marcado confidencial por gente, sem termo nenhum no texto",
  },
  {
    description: "Reembolso de férias coletivas do escritório",
    category: null,
    confidential: false,
    sensivel: false,
    porque: "revisado como operacional — a decisão humana vence o texto",
  },
  {
    description: "Assinatura de software",
    category: null,
    confidential: null,
    sensivel: false,
    porque: "não revisado e sem indício: operacional",
  },
];

const criados: string[] = [];

beforeEach(async () => {
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
  for (const c of CASOS) {
    const i = await prisma.invoice.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        type: "PAYABLE",
        description: c.description,
        amount: 100,
        dueDate: new Date("2026-03-10"),
        category: c.category,
        confidential: c.confidential ?? null,
      },
    });
    criados.push(i.id);
  }
});

afterEach(async () => {
  criados.splice(0);
  await prisma.invoice.deleteMany({ where: { tenantId: TENANT } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
});

describe("classificação de remuneração — memória × SQL", () => {
  it.each(CASOS)(
    "$description → $porque",
    async ({ description, category, confidential, sensivel }) => {
      expect(
        isSensitiveInvoice({
          description,
          category,
          confidential: confidential ?? null,
        }),
      ).toBe(sensivel);
    },
  );

  it("o filtro SQL devolve exatamente o que a checagem aprova", async () => {
    const visiveis = await prisma.invoice.findMany({
      where: {
        AND: [{ tenantId: TENANT, deletedAt: null }, excludeSensitiveWhere()],
      },
      select: { description: true, category: true, confidential: true },
    });

    const esperadas = CASOS.filter((c) => !c.sensivel)
      .map((c) => c.description)
      .sort();
    expect(visiveis.map((v) => v.description).sort()).toEqual(esperadas);

    // E a recíproca: nada que o SQL deixou passar é sensível em memória.
    for (const v of visiveis) {
      expect(isSensitiveInvoice(v)).toBe(false);
    }
  });

  it("o total filtrado não deixa deduzir a folha pela diferença", async () => {
    const [todos, visiveis] = await Promise.all([
      prisma.invoice.aggregate({
        _sum: { amount: true },
        _count: { _all: true },
        where: { tenantId: TENANT, deletedAt: null },
      }),
      prisma.invoice.aggregate({
        _sum: { amount: true },
        _count: { _all: true },
        where: {
          AND: [{ tenantId: TENANT, deletedAt: null }, excludeSensitiveWhere()],
        },
      }),
    ]);

    const sensiveis = CASOS.filter((c) => c.sensivel).length;
    expect(todos._count._all).toBe(CASOS.length);
    // O total restrito some junto com as linhas: a contagem bate com o que a
    // lista mostra, então subtrair um do outro não revela nada — porque o
    // total cheio nunca é entregue a quem não pode vê-lo.
    expect(visiveis._count._all).toBe(CASOS.length - sensiveis);
  });
});

describe("precedência da classificação explícita", () => {
  it("vínculo com cargo vence até uma revisão que disse 'operacional'", () => {
    // Evidência estrutural: o lançamento está preso ao cargo de uma pessoa.
    // Nenhuma marcação manual justifica expor isso.
    expect(
      isSensitiveInvoice({
        description: "Qualquer coisa",
        userSpaceRoleId: "role-1",
        confidential: false,
      }),
    ).toBe(true);
  });

  it("'operacional' explícito vence a heurística de texto", () => {
    // Sem essa precedência, marcar não teria efeito e a revisão seria teatro.
    expect(
      isSensitiveInvoice({
        description: "Provisão de férias do imóvel alugado",
        confidential: false,
      }),
    ).toBe(false);
  });

  it("não revisado com indício de remuneração continua protegido", () => {
    // O estado de TODO lançamento histórico até o backfill.
    expect(
      isSensitiveInvoice({
        description: "Salário de outubro",
        confidential: null,
      }),
    ).toBe(true);
  });
});
