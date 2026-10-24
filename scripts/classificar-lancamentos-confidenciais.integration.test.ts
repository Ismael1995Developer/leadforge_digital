/**
 * O backfill de confidencialidade só grava o que é inequívoco.
 *
 * O risco desta etapa não é deixar de classificar — é classificar demais.
 * Marcar por texto esconderia custo operacional legítimo do administrador, de
 * forma permanente e silenciosa. Estes testes provam que o script separa
 * "dá para decidir sozinho" de "precisa de gente", e que rodar duas vezes não
 * atropela decisão humana.
 *
 * Como rodar localmente:
 *   npm run test -- classificar-lancamentos
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@backend/lib/prisma";
import {
  aplicarDeterministico,
  levantarClassificacao,
} from "./classificar-lancamentos-confidenciais";

const TENANT = `classif-${randomUUID().slice(0, 8)}`;

async function lancamento(opts: {
  description: string;
  category?: string | null;
  userSpaceRoleId?: string | null;
  confidential?: boolean | null;
}) {
  return prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space: "marketing",
      type: "PAYABLE",
      description: opts.description,
      amount: 100,
      dueDate: new Date("2026-03-10"),
      category: opts.category ?? null,
      userSpaceRoleId: opts.userSpaceRoleId ?? null,
      confidential: opts.confidential ?? null,
    },
  });
}

beforeEach(async () => {
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
});

afterEach(async () => {
  await prisma.invoice.deleteMany({ where: { tenantId: TENANT } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
});

describe("levantarClassificacao", () => {
  it("separa determinístico, ambíguo e sem indício", async () => {
    await lancamento({
      description: "Pagar colaborador — Fulano",
      category: "Folha de pagamento",
    });
    await lancamento({ description: "Vínculo", userSpaceRoleId: "role-1" });
    // Só o TEXTO denuncia: é exatamente o que não pode ser automático.
    await lancamento({ description: "Salário de setembro" });
    await lancamento({
      description: "Conta de internet",
      category: "Internet",
    });

    const r = await levantarClassificacao(TENANT);
    expect(r.total).toBe(4);
    expect(r.deterministicos).toBe(2);
    expect(r.ambiguos).toHaveLength(1);
    expect(r.ambiguos[0].description).toBe("Salário de setembro");
    expect(r.semIndicio).toBe(1);
  });

  it("não reconta o que já foi classificado por gente", async () => {
    await lancamento({
      description: "Consultoria",
      confidential: true,
    });
    await lancamento({ description: "Aluguel", confidential: false });

    const r = await levantarClassificacao(TENANT);
    expect(r.jaClassificados).toBe(2);
    expect(r.deterministicos).toBe(0);
    expect(r.ambiguos).toHaveLength(0);
  });
});

describe("aplicarDeterministico", () => {
  it("grava vínculo e categoria oficial — e NADA por texto", async () => {
    const porTexto = await lancamento({ description: "Salário de setembro" });
    const operacional = await lancamento({ description: "Conta de internet" });
    await lancamento({
      description: "Pagar colaborador",
      category: "Folha de pagamento",
    });
    await lancamento({ description: "Vínculo", userSpaceRoleId: "role-1" });

    const r = await aplicarDeterministico(TENANT);
    expect(r.porVinculo).toBe(1);
    expect(r.porCategoria).toBe(1);

    // O caso de texto continua SEM classificação — esperando gente.
    const depois = await prisma.invoice.findUniqueOrThrow({
      where: { id: porTexto.id },
      select: { confidential: true },
    });
    expect(depois.confidential).toBeNull();

    // E o operacional também: o script nunca afirma "isto é operacional".
    const op = await prisma.invoice.findUniqueOrThrow({
      where: { id: operacional.id },
      select: { confidential: true },
    });
    expect(op.confidential).toBeNull();
  });

  it("preenche o motivo certo para cada categoria", async () => {
    const folha = await lancamento({
      description: "a",
      category: "Folha de pagamento",
    });
    const terceiro = await lancamento({
      description: "b",
      category: "Terceiros",
    });
    const socio = await lancamento({
      description: "c",
      category: "Distribuição de lucro",
    });
    await aplicarDeterministico(TENANT);

    const ler = async (id: string) =>
      (
        await prisma.invoice.findUniqueOrThrow({
          where: { id },
          select: { confidentialReason: true },
        })
      ).confidentialReason;

    expect(await ler(folha.id)).toBe("PAYROLL");
    expect(await ler(terceiro.id)).toBe("THIRD_PARTY");
    expect(await ler(socio.id)).toBe("PARTNER_PAYOUT");
  });

  it("é idempotente e NUNCA atropela decisão humana", async () => {
    // Alguém revisou e disse que esta folha é operacional (um reembolso
    // lançado na categoria errada, digamos). O backfill não pode desfazer.
    const revisado = await lancamento({
      description: "Reembolso",
      category: "Folha de pagamento",
      confidential: false,
    });

    const primeira = await aplicarDeterministico(TENANT);
    const segunda = await aplicarDeterministico(TENANT);
    expect(primeira.porCategoria).toBe(0);
    expect(segunda.porCategoria).toBe(0);

    const depois = await prisma.invoice.findUniqueOrThrow({
      where: { id: revisado.id },
      select: { confidential: true },
    });
    expect(depois.confidential).toBe(false);
  });

  it("valores históricos não são alterados pelo backfill", async () => {
    const antes = await lancamento({
      description: "Pagar colaborador",
      category: "Folha de pagamento",
    });
    await aplicarDeterministico(TENANT);
    const depois = await prisma.invoice.findUniqueOrThrow({
      where: { id: antes.id },
    });
    // Só as duas colunas novas mudam; o dinheiro e as datas ficam como estavam.
    expect(Number(depois.amount)).toBe(Number(antes.amount));
    expect(depois.dueDate.toISOString()).toBe(antes.dueDate.toISOString());
    expect(depois.description).toBe(antes.description);
    expect(depois.category).toBe(antes.category);
    expect(depois.status).toBe(antes.status);
  });
});
